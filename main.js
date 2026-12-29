require('dotenv').config();
const TelegramBot = require('node-telegram-bot-api');
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { launchUserBot } = require('./bot-runtime');
const { tmdb, shape, app, saTrending, saSearch } = require('./server');
const webPort=Number(process.env.PORT||3000);
app.listen(webPort,()=>console.log(`[TOYIN] Mini App/API listening on ${webPort}`));
const token=process.env.BOT_TOKEN, ownerId=String(process.env.OWNER_ID||'');
if(!token) throw new Error('Set BOT_TOKEN in .env');
if(!process.env.STREAMING_AVAILABILITY_API_KEY) console.warn('[TOYIN] STREAMING_AVAILABILITY_API_KEY is empty; catalogue/search will fail until configured.');
const bot=new TelegramBot(token,{polling:true});
const dbPath=path.resolve(process.env.DATABASE_PATH||'./data/toyin-cenema.json');
fs.mkdirSync(path.dirname(dbPath),{recursive:true});
let db={users:[],force:[],quality:{},movieQuality:{},live:[],price:0,mode:'public',access:[],createAccess:[],bots:[]};
try{db={...db,...JSON.parse(fs.readFileSync(dbPath,'utf8'))};}catch{}
const save=()=>fs.writeFileSync(dbPath,JSON.stringify(db,null,2));
const runningUserBots=new Map();
const encKey=()=>{const raw=process.env.BOT_TOKEN_ENCRYPTION_KEY||'';if(!raw)throw new Error('Set BOT_TOKEN_ENCRYPTION_KEY (32+ random characters) before saving bot tokens.');return crypto.createHash('sha256').update(raw).digest();};
function encryptToken(token){const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',encKey(),iv);const body=Buffer.concat([cipher.update(token,'utf8'),cipher.final()]);return [iv.toString('base64'),cipher.getAuthTag().toString('base64'),body.toString('base64')].join('.');}
function decryptToken(value){const [iv,tag,body]=value.split('.');const decipher=crypto.createDecipheriv('aes-256-gcm',encKey(),Buffer.from(iv,'base64'));decipher.setAuthTag(Buffer.from(tag,'base64'));return Buffer.concat([decipher.update(Buffer.from(body,'base64')),decipher.final()]).toString('utf8');}
function persistBot(r){save();}
function startUserBotRecord(r){if(r.enabled===false||runningUserBots.has(r.id))return;const copy={...r,token:decryptToken(r.encryptedToken)};const runtime=launchUserBot(copy,()=>{const i=db.bots.findIndex(x=>x.id===r.id);if(i>=0){db.bots[i]={...db.bots[i],mode:copy.mode,access:copy.access,users:copy.users};save();}});runningUserBots.set(r.id,runtime);}
function startSavedBots(){for(const r of db.bots||[]){try{startUserBotRecord(r);}catch(e){console.error('[bot restore]',r.username,e.message);}}}
const canCreate=id=>isOwner(id)||(db.createAccess||[]).some(x=>String(x.id)===String(id));
const allowedMain=id=>isOwner(id)||db.mode!=='private'||(db.access||[]).some(x=>String(x.id)===String(id));
const sessions=new Map(), cache=new Map(), PAGE=7;
function requiredChannels(){
  const env=(process.env.FORCE_JOIN_CHANNELS||'').split(',').map(x=>x.trim()).filter(Boolean).map(x=>({chat:x, url:x.startsWith('@')?`https://t.me/${x.slice(1)}`:null, label:x}));
  const saved=(db.force||[]).map(x=>typeof x==='string'?{chat:x,url:x.startsWith('@')?`https://t.me/${x.slice(1)}`:null,label:x}:x);
  return [...new Map([...env,...saved].map(x=>[String(x.chat),x])).values()];
}
const esc=s=>String(s??'').replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const isOwner=id=>String(id)===ownerId;
const keyboard=rows=>({inline_keyboard:rows});
const MINI_APP_URL=(process.env.MINI_APP_URL||process.env.APP_URL||'').replace(/\/$/,'');
function miniAppButton(text,id,type,season,episode,action){if(!MINI_APP_URL)return {text,callback_data:'mini_missing'};const q=new URLSearchParams({id:String(id),type,action});if(season)q.set('season',String(season));if(episode)q.set('episode',String(episode));return {text,url:`${MINI_APP_URL}/?${q.toString()}`};}
function remember(u){const old=db.users.find(x=>String(x.id)===String(u.id));if(old){old.first_name=u.first_name||old.first_name||'';old.username=u.username||old.username||'';}else db.users.push({id:u.id,first_name:u.first_name||'',username:u.username||''});save();}
async function joined(id){if(isOwner(id))return true;for(const ch of requiredChannels()){try{const m=await bot.getChatMember(ch.chat,id);if(!['creator','administrator','member'].includes(m.status))return false;}catch{return false;}}return true;}
async function joinPrompt(chatId){const channels=requiredChannels();const rows=channels.map(x=>[{text:`📢 JOIN ${String(x.label||x.chat).slice(0,45)}`,...(x.url?{url:x.url}:{callback_data:'noop'})}]);rows.push([{text:'✅ I HAVE JOINED',callback_data:'checkjoin'}]);return bot.sendMessage(chatId,'🔒 <b>CHANNEL SUBSCRIPTION REQUIRED</b>\nJoin every channel below, then tap I HAVE JOINED.',{parse_mode:'HTML',reply_markup:keyboard(rows)});}
async function ytsTorrents(title, year){
  const params=new URLSearchParams({query_term:title,limit:'10',sort_by:'seeds',order_by:'desc'});
  const {data}=await axios.get(`https://yts.mx/api/v2/list_movies.json?${params.toString()}`,{timeout:15000,headers:{'User-Agent':'TOYIN-CENEMA/1.0'}});
  const movies=data?.data?.movies||[];
  const normalized=String(title||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  const match=movies.find(x=>String(x.title||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()===normalized && (!year || Number(x.year)===Number(String(year).slice(0,4))))
    || movies.find(x=>String(x.title||'').toLowerCase().includes(normalized) && (!year || Math.abs(Number(x.year)-Number(String(year).slice(0,4)))<=1))
    || movies[0];
  return (match?.torrents||[]).filter(t=>t.url||t.hash).slice(0,4).map(t=>({quality:t.quality||'Unknown',type:t.type||'torrent',size:t.size||'',url:t.download||(t.hash?`https://yts.mx/torrent/download/${t.hash}`:t.url)}));
}
async function trending(){const k='trend';if(cache.has(k)&&Date.now()-cache.get(k).time<300000)return cache.get(k).items;const items=await saTrending();cache.set(k,{items,time:Date.now()});return items;}
function listMarkup(items,page,uid){const start=page*PAGE,rows=items.slice(start,start+PAGE).map((m,i)=>[{text:`🎬 ${start+i+1}. ${m.title}`.slice(0,60),callback_data:`title:${m.media_type||'movie'}:${m.id}`}]);const nav=[];if(page)nav.push({text:'⬅️ PREVIOUS',callback_data:`page:${page-1}`});nav.push({text:`${page+1}/${Math.max(1,Math.ceil(items.length/PAGE))}`,callback_data:'noop'});if(start+PAGE<items.length)nav.push({text:'NEXT ➡️',callback_data:`page:${page+1}`});const botUser=(process.env.BOT_USERNAME||'').replace(/^@/,'');const groupBtn=botUser?{text:'➕ Add Group',url:`https://t.me/${botUser}?startgroup=true`}:{text:'➕ Add Group',callback_data:'addgroup_missing'};const channelBtn=botUser?{text:'📣 Add Channel',url:`https://t.me/${botUser}?startchannel=true`}:{text:'📣 Add Channel',callback_data:'addgroup_missing'};rows.push(nav,[{text:'🔎 Search Movie',callback_data:'search'}],[{text:'👤 Account & Sub',callback_data:'account'}]);if(canCreate(uid))rows.push([{text:'🤖 CREATE MY BOT',callback_data:'createbot'}]);rows.push([groupBtn,channelBtn],[{text:'🎞 My Live Movies',callback_data:'live'}]);if(isOwner(uid))rows.push([{text:'🛠 ADMIN',callback_data:'admin'}]);return keyboard(rows);}
async function sendList(chatId,items,page=0,uid=chatId,editMsg){if(!items.length)return bot.sendMessage(chatId,'No titles found.');page=Math.max(0,Math.min(page,Math.ceil(items.length/PAGE)-1));sessions.set(chatId,{mode:'list',items,page});const m=items[page*PAGE];const caption=`🎬 <b>${esc(process.env.BOT_NAME||'TOYIN CENEMA')}</b>\n\n🔥 FEATURED: <b>${esc(m.title)}</b>\n\nChoose a title below. Page ${page+1}/${Math.ceil(items.length/PAGE)}.`;const opts={parse_mode:'HTML',reply_markup:listMarkup(items,page,uid)};if(editMsg){try{return await bot.editMessageText(caption,{chat_id:chatId,message_id:editMsg,...opts});}catch{}}
if(m.poster||process.env.START_IMAGE){try{return await bot.sendPhoto(chatId,m.poster||process.env.START_IMAGE,{caption, ...opts});}catch{}}return bot.sendMessage(chatId,caption,opts);}
async function showTitle(chatId,type,id,uid){
  const tv=type==='tv';
  if(!/^\d+$/.test(String(id))) throw new Error('Invalid movie or TV title ID.');
  const d=await tmdb(`/${tv?'tv':'movie'}/${id}`,{append_to_response:'videos,credits'});
  if(!d || d.success===false) throw new Error(d?.status_message||'Movie details were not returned by TMDB.');
  const m=shape({...d,media_type:type});
  const trailer=d.videos?.results?.find(x=>x.site==='YouTube'&&x.type==='Trailer');
  const rows=[];
  if(trailer)rows.push([{text:'▶️ WATCH TRAILER',url:`https://www.youtube.com/watch?v=${trailer.key}`}]);
  rows.push([miniAppButton('🎬 WATCH',id,type,1,1,'watch'),miniAppButton('⬇️ DOWNLOAD',id,type,1,1,'download')]);
  rows.push([MINI_APP_URL?{text:'⏱ LIVE PLAYBACK TIME',url:`${MINI_APP_URL}/?${new URLSearchParams({id:String(id),type,action:'watch'}).toString()}`}:{text:'⏱ LIVE PLAYBACK TIME',callback_data:'mini_missing'}]);
  rows.push([{text:'🔥 TRENDING',callback_data:'trending'},{text:'🔎 SEARCH',callback_data:'search'}]);
  if(tv&&Array.isArray(d.seasons)&&d.seasons.length){
    const seasons=d.seasons.filter(x=>Number(x.season_number)>0).slice(0,20);
    for(let i=0;i<seasons.length;i+=2)rows.push(seasons.slice(i,i+2).map(x=>({text:`📺 S${x.season_number} (${x.episode_count})`,callback_data:`season:${id}:${x.season_number}`})));
  }
  if(isOwner(uid))rows.push([{text:'⚙️ SET QUALITY FOR THIS TITLE',callback_data:`settitlequality:${id}`}]);
  rows.push([{text:'⬅️ BACK TO MOVIES',callback_data:'back'}]);
  const title=String(m?.title||d.title||d.name||'Selected title').slice(0,180);
  const overview=String(m?.overview||d.overview||'No synopsis available.').slice(0,2500);
  const cap=`🎬 <b>${esc(title)}</b>\n⭐ Rating: ${m?.rating??'N/A'}\n📅 Release: ${esc(m?.release_date||d.release_date||d.first_air_date||'N/A')}\n🎚 Quality: ${db.movieQuality?.[id]||db.quality?.[uid]||process.env.DEFAULT_QUALITY||'720p'}\n\n${esc(overview)}`;
  const markup=keyboard(rows);
  if(m?.poster && cap.length<=1000){
    try{return await bot.sendPhoto(chatId,m.poster,{caption:cap,parse_mode:'HTML',reply_markup:markup});}
    catch(e){console.warn('[movie details photo fallback]',e.response?.body?.description||e.message);}
  }
  const safeText=cap.length>3900?cap.slice(0,3890)+'…':cap;
  try{return await bot.sendMessage(chatId,safeText,{parse_mode:'HTML',reply_markup:markup});}
  catch(e){
    console.warn('[movie details keyboard fallback]',e.response?.body?.description||e.response?.data?.description||e.message);
    return bot.sendMessage(chatId,safeText,{parse_mode:'HTML'});
  }
}
bot.onText(/^\/start(?:\s|$)/,async msg=>{remember(msg.from);if(!allowedMain(msg.from.id))return bot.sendMessage(msg.chat.id,'🔒 This bot is currently private. Ask the owner for access.');if(!(await joined(msg.from.id)))return joinPrompt(msg.chat.id);try{await sendList(msg.chat.id,await trending(),0,msg.from.id);}catch(e){console.error(e);bot.sendMessage(msg.chat.id,`Catalogue unavailable: ${esc(e.message)}` ,{parse_mode:'HTML'});}});
bot.onText(/^\/admin$/,async msg=>{if(!isOwner(msg.from.id))return;bot.sendMessage(msg.chat.id,`🛠 OWNER PANEL\nUsers: ${db.users.length}\nBots: ${(db.bots||[]).length}\nMode: ${db.mode||'public'}\nForce-join channels: ${requiredChannels().length}\nPrice: NGN ${db.price||0}/month`,{reply_markup:keyboard([[{text:'🌐 PUBLIC / PRIVATE',callback_data:'mainmode'}],[{text:'🔐 ADD USER ACCESS',callback_data:'mainaccess'}],[{text:'➖ REMOVE USER ACCESS',callback_data:'mainremove'}],[{text:'🤖 BOT MANAGEMENT',callback_data:'botmanage'}],[{text:'➕ ALLOW BOT CREATION',callback_data:'createaccess'}],[{text:'👤 USERS',callback_data:'adusers'}],[{text:'📣 BROADCAST',callback_data:'broadcast'}],[{text:'➕ ADD FORCE JOIN',callback_data:'force'}],[{text:'📋 LIST FORCE JOIN',callback_data:'forcelist'}],[{text:'➖ REMOVE FORCE JOIN',callback_data:'forceremove'}],[{text:'💰 PRICING',callback_data:'pricing'}],[{text:'🎞 LIVE MOVIES',callback_data:'adminlive'}],[{text:'🎚 SET MOVIE QUALITY',callback_data:'moviequality'}]])});});
bot.on('callback_query',async q=>{const chat=q.message?.chat?.id||q.from.id,uid=q.from.id,data=q.data||'';try{await bot.answerCallbackQuery(q.id);}catch(e){console.warn('[callback acknowledgement]',e.message);}try{
if(data==='noop')return;if(data==='addgroup_missing')return bot.sendMessage(chat,'Set BOT_USERNAME in your environment to enable Add Group and Add Channel links.');if(data==='createbot'){if(!canCreate(uid))return bot.sendMessage(chat,'Bot creation is restricted. Ask the owner to grant you access.');sessions.set(chat,{mode:'createbot'});return bot.sendMessage(chat,'🤖 BOT CREATION\n1. Open @BotFather in Telegram.\n2. Create a bot with /newbot and copy its token.\n3. Paste the token here.\nYour token is validated and stored encrypted. Never share it with anyone else.');}
if(data==='mini_missing')return bot.sendMessage(chat,'Mini App is not configured yet. Set MINI_APP_URL to your deployed HTTPS Mini App address.');
if(data==='checkjoin'){if(await joined(uid))return sendList(chat,await trending(),0,uid);return bot.answerCallbackQuery(q.id,{text:'Join all required channels first.',show_alert:true});}
if(!allowedMain(uid))return bot.sendMessage(chat,'🔒 This bot is private. Ask the owner for access.');if(!isOwner(uid) && requiredChannels().length && !(await joined(uid)))return joinPrompt(chat);
if(data==='back'){const s=sessions.get(chat);return sendList(chat,s?.items||await trending(),s?.page||0,uid,q.message.message_id);}
if(data.startsWith('page:')){const s=sessions.get(chat);if(s)return sendList(chat,s.items,Number(data.split(':')[1]),uid,q.message.message_id);}
if(data==='search'){sessions.set(chat,{mode:'search'});return bot.sendMessage(chat,'🔎 Send the movie or TV series title.');}
if(data==='trending')return sendList(chat,await trending(),0,uid);
if(data==='account')return bot.sendMessage(chat,`👤 ACCOUNT & SUB\nID: ${uid}\nPreferred playback: BingeAPI\nBot creation: ${canCreate(uid)?'Enabled':'Ask owner for access'}`);
if(data==='quality')return bot.sendMessage(chat,'Choose preferred quality:',{reply_markup:keyboard([['360p','480p','720p','1080p'].map(x=>({text:x,callback_data:`quality:${x}`})),[{text:'⬅️ BACK',callback_data:'back'}]])});
if(data.startsWith('quality:')){db.quality[uid]=data.split(':')[1];save();return bot.sendMessage(chat,`Preferred quality set to ${db.quality[uid]}.`);}
if(data==='moviequality'){if(!isOwner(uid))return; sessions.set(chat,{mode:'moviequality'}); return bot.sendMessage(chat,'Send the TMDB movie/TV ID and quality separated by |\nExample: 12345|1080p\nAllowed: 360p, 480p, 720p, 1080p.');}
if(data.startsWith('settitlequality:')){if(!isOwner(uid))return;const id=data.split(':')[1];sessions.set(chat,{mode:'titlequality',id});return bot.sendMessage(chat,`Send quality for TMDB title ${id}: 360p, 480p, 720p, or 1080p.`);}
if(data==='live')return bot.sendMessage(chat,db.live.length?`🎞 MY LIVE MOVIES\n${db.live.map(esc).join('\n')}`:'No live movie announcements.');
if(data.startsWith('title:')){if(!(await joined(uid)))return joinPrompt(chat);const [,type,id]=data.split(':');return showTitle(chat,type,id,uid);}
if(data.startsWith('season:')){const [,id,se]=data.split(':');const d=await tmdb(`/tv/${id}/season/${se}`);const eps=d.episodes||[];const rows=[];for(let i=0;i<eps.length;i+=4){rows.push(eps.slice(i,i+4).map(e=>({text:`▶️ EP ${String(e.episode_number).padStart(2,'0')}`,callback_data:`episode:${id}:${se}:${e.episode_number}`})));}rows.push([{text:'⬅️ BACK',callback_data:'back'}]);return bot.sendMessage(chat,`📺 SEASON ${se}\nChoose an episode:`,{reply_markup:keyboard(rows)});}
if(data.startsWith('episode:')){const [,id,se,ep]=data.split(':');const d=await tmdb(`/tv/${id}/season/${se}/episode/${ep}`);const rows=[[miniAppButton('🎬 WATCH',id,'tv',se,ep,'watch'),miniAppButton('⬇️ DOWNLOAD',id,'tv',se,ep,'download')],[{text:'⬅️ BACK TO EPISODES',callback_data:`season:${id}:${se}`}]];const caption=`📺 <b>${esc(d.name||`Episode ${ep}`)}</b>\nSeason ${se} • Episode ${ep}\nQuality: ${db.movieQuality[id]||db.quality[uid]||process.env.DEFAULT_QUALITY||'720p'}`;if(d.still_path){try{return await bot.sendPhoto(chat,`https://image.tmdb.org/t/p/w500${d.still_path}`,{caption,parse_mode:'HTML',reply_markup:keyboard(rows)});}catch{}}return bot.sendMessage(chat,caption,{parse_mode:'HTML',reply_markup:keyboard(rows)});}
if(data.startsWith('watch:')){const parts=data.split(':');const id=parts[1],type=parts[2],season=type==='tv'?Number(parts[3])||1:1,episode=type==='tv'?Number(parts[4])||1:1;return bot.sendMessage(chat,'Opening the BingeAPI player:',{reply_markup:keyboard([[miniAppButton('▶️ OPEN STREAM PLAYER',id,type,season,episode,'watch')]])});}
if(data.startsWith('download:')){const parts=data.split(':');const id=parts[1],type=parts[2];const season=type==='tv'?Number(parts[3]):1,episode=type==='tv'?Number(parts[4]):1;return bot.sendMessage(chat,'Open the BingeAPI player. Use its Download control if available.',{reply_markup:keyboard([[miniAppButton('⬇️ OPEN STREAM PLAYER',id,type,season,episode,'download')]])});}
if(data.startsWith('pickq:')){const parts=data.split(':');const id=parts[2],type=parts[3],season=type==='tv'?Number(parts[4])||1:1,episode=type==='tv'?Number(parts[5])||1:1;return bot.sendMessage(chat,'BingeAPI manages playback servers and quality inside its player.',{reply_markup:keyboard([[miniAppButton('▶️ OPEN STREAM PLAYER',id,type,season,episode,'watch')]])});}
if(data==='forcelist'){if(!isOwner(uid))return;const list=requiredChannels().map((x,i)=>`${i+1}. ${x.label||x.chat}`).join('\n');return bot.sendMessage(chat,list||'No force-join channels configured.');}
if(data.startsWith('botdetail:')){if(!isOwner(uid))return;const id=data.split(':')[1],r=db.bots.find(x=>x.id===id);if(!r)return bot.sendMessage(chat,'Bot record not found.');return bot.sendMessage(chat,`🤖 @${r.username}\nOwner ID: ${r.ownerId}\nMode: ${r.mode}\nUsers: ${(r.users||[]).length}\nAllowed: ${(r.access||[]).length}`,{reply_markup:keyboard([[{text:'▶️ START',callback_data:`botstart:${id}`},{text:'⏹ STOP',callback_data:`botstop:${id}`}],[{text:'🌐 TOGGLE PUBLIC/PRIVATE',callback_data:`botmode:${id}`}],[{text:'➕ ADD ACCESS',callback_data:`botaccess:${id}`},{text:'➖ REMOVE ACCESS',callback_data:`botrevoke:${id}`}],[{text:'🗑 DELETE BOT',callback_data:`botdelete:${id}`}],[{text:'⬅️ BOT LIST',callback_data:'botmanage'}]])});}
if(data.startsWith('botstart:')){if(!isOwner(uid))return;const id=data.split(':')[1],r=db.bots.find(x=>x.id===id);if(!r)return bot.sendMessage(chat,'Bot not found.');r.enabled=true;save();startUserBotRecord(r);return bot.sendMessage(chat,`Started @${r.username}.`);}
if(data.startsWith('botstop:')){if(!isOwner(uid))return;const id=data.split(':')[1],r=db.bots.find(x=>x.id===id),runtime=runningUserBots.get(id);if(r)r.enabled=false;if(runtime){await runtime.stopPolling();runningUserBots.delete(id);}save();return bot.sendMessage(chat,'Bot stopped and will remain stopped after restart.');}
if(data.startsWith('botmode:')){if(!isOwner(uid))return;const id=data.split(':')[1],r=db.bots.find(x=>x.id===id);if(!r)return bot.sendMessage(chat,'Bot not found.');r.mode=r.mode==='public'?'private':'public';const old=runningUserBots.get(id);if(old){await old.stopPolling();runningUserBots.delete(id);startUserBotRecord(r);}save();return bot.sendMessage(chat,`@${r.username} is now ${r.mode.toUpperCase()}.`);}
if(data.startsWith('botaccess:')||data.startsWith('botrevoke:')){if(!isOwner(uid))return;const [action,id]=data.split(':');sessions.set(chat,{mode:action==='botaccess'?'botaccess':'botrevoke',botId:id});return bot.sendMessage(chat,'Send the Telegram user ID.');}
if(data.startsWith('botdelete:')){if(!isOwner(uid))return;const id=data.split(':')[1],r=db.bots.find(x=>x.id===id);const runtime=runningUserBots.get(id);if(runtime)await runtime.stopPolling();runningUserBots.delete(id);db.bots=db.bots.filter(x=>x.id!==id);save();return bot.sendMessage(chat,`Deleted @${r?.username||id} from this installation.`);}
if(['admin','adusers','broadcast','force','forceremove','pricing','adminlive','mainmode','mainaccess','mainremove','botmanage','createaccess'].includes(data)){if(!isOwner(uid))return;if(data==='admin')return bot.sendMessage(chat,'🛠 OWNER PANEL',{reply_markup:keyboard([[{text:'🌐 PUBLIC / PRIVATE',callback_data:'mainmode'}],[{text:'🔐 ADD USER ACCESS',callback_data:'mainaccess'}],[{text:'➖ REMOVE USER ACCESS',callback_data:'mainremove'}],[{text:'🤖 BOT MANAGEMENT',callback_data:'botmanage'}],[{text:'➕ ALLOW BOT CREATION',callback_data:'createaccess'}],[{text:'👤 USERS',callback_data:'adusers'}]])});if(data==='adusers')return bot.sendMessage(chat,db.users.slice(0,200).map(x=>`@${x.username||'no_username'} — ${x.first_name||''} — ID: ${x.id}`).join('\n')||'No users');if(data==='botmanage'){const rows=(db.bots||[]).map(b=>[{text:`🤖 @${b.username} · ${b.mode}`,callback_data:`botdetail:${b.id}`}]);rows.push([{text:'⬅️ OWNER MENU',callback_data:'admin'}]);return bot.sendMessage(chat,'🤖 BOT MANAGEMENT\nSelect a bot to manage:',{reply_markup:keyboard(rows)});}sessions.set(chat,{mode:data});return bot.sendMessage(chat,({mainmode:'Send PUBLIC or PRIVATE to change the main bot mode.',mainaccess:'Send the Telegram user ID to grant main-bot access.',mainremove:'Send the Telegram user ID to revoke main-bot access.',createaccess:'Send the Telegram user ID to allow that user to create bots.',broadcast:'Send the message to broadcast.',force:'Send a public channel @username, or a private channel as: -100CHANNEL_ID|https://t.me/+INVITE_LINK. The bot must be an administrator in that channel.',forceremove:'Send the channel @username or its numeric chat ID to remove.',pricing:'Send the monthly price as a number.',adminlive:'Send a live movie announcement.'})[data]);}
}catch(e){console.error('[callback]',e);bot.sendMessage(chat,`Request failed: ${esc(e.message)}`,{parse_mode:'HTML'});}});
bot.on('message',async msg=>{if(!msg.text||msg.text.startsWith('/'))return;remember(msg.from);if(!isOwner(msg.from.id)&&requiredChannels().length&&!(await joined(msg.from.id)))return joinPrompt(msg.chat.id);const s=sessions.get(msg.chat.id);if(!s)return;const text=msg.text.trim();try{
if(s.mode==='createbot'){if(!canCreate(msg.from.id))return bot.sendMessage(msg.chat.id,'You are not allowed to create bots.');let info;try{const probe=new TelegramBot(text);info=await probe.getMe();await probe.close?.();}catch(e){return bot.sendMessage(msg.chat.id,'That token is invalid or Telegram could not validate it. Copy the full token from @BotFather and try again.');}if((db.bots||[]).some(b=>b.username===info.username))return bot.sendMessage(msg.chat.id,'This bot is already registered here.');try{const record={id:crypto.randomBytes(8).toString('hex'),ownerId:String(msg.from.id),username:info.username,first_name:info.first_name,encryptedToken:encryptToken(text),mode:'public',enabled:true,access:[],users:[],createdAt:new Date().toISOString()};db.bots.push(record);save();const runtimeRecord={...record,token:text};const runtime=launchUserBot(runtimeRecord,()=>{record.mode=runtimeRecord.mode;record.access=runtimeRecord.access;record.users=runtimeRecord.users;save();});runningUserBots.set(record.id,runtime);sessions.delete(msg.chat.id);return bot.sendMessage(msg.chat.id,`✅ Bot connected: @${info.username}\nYour bot is running. Send /start to it.\nUse /admin inside your new bot to manage public/private mode and access.`);}catch(e){return bot.sendMessage(msg.chat.id,`Could not save bot: ${esc(e.message)}`);}}
if(s.mode==='botaccess'||s.mode==='botrevoke'){if(!isOwner(msg.from.id))return;if(!/^\d+$/.test(text))return bot.sendMessage(msg.chat.id,'Send a numeric Telegram user ID.');const r=db.bots.find(x=>x.id===s.botId);if(!r)return bot.sendMessage(msg.chat.id,'Bot not found.');r.access=r.access||[];if(s.mode==='botaccess'&&!r.access.some(x=>String(x.id)===text))r.access.push({id:text});if(s.mode==='botrevoke')r.access=r.access.filter(x=>String(x.id)!==text);save();sessions.delete(msg.chat.id);return bot.sendMessage(msg.chat.id,s.mode==='botaccess'?'Bot access granted.':'Bot access revoked.');}
if(s.mode==='mainmode'){if(!isOwner(msg.from.id))return;const mode=text.toLowerCase();if(!['public','private'].includes(mode))return bot.sendMessage(msg.chat.id,'Send PUBLIC or PRIVATE.');db.mode=mode;save();sessions.delete(msg.chat.id);return bot.sendMessage(msg.chat.id,`Main bot mode is now ${mode.toUpperCase()}.`);}
if(s.mode==='mainaccess'||s.mode==='mainremove'||s.mode==='createaccess'){if(!isOwner(msg.from.id))return;if(!/^\d+$/.test(text))return bot.sendMessage(msg.chat.id,'Send a numeric Telegram user ID.');const key=s.mode==='mainaccess'?'access':s.mode==='mainremove'?'access':'createAccess';db[key]=db[key]||[];if(s.mode==='mainremove')db[key]=db[key].filter(x=>String(x.id)!==text);else if(!db[key].some(x=>String(x.id)===text))db[key].push({id:text});save();sessions.delete(msg.chat.id);return bot.sendMessage(msg.chat.id,s.mode==='mainremove'?'Access revoked.':s.mode==='createaccess'?'Bot creation permission granted.':'Main-bot access granted.');}
if(s.mode==='search'){sessions.delete(msg.chat.id);const items=await saSearch(text);return sendList(msg.chat.id,items,0,msg.from.id);}
if(!isOwner(msg.from.id))return;
if(s.mode==='moviequality'||s.mode==='titlequality'){const parts=(s.mode==='titlequality'?`${s.id}|${text}`:text).split('|').map(x=>x.trim());const id=parts[0],quality=parts[1];if(!/^\d+$/.test(id)||!['360p','480p','720p','1080p'].includes(quality))return bot.sendMessage(msg.chat.id,'Use TMDB_ID|360p (or 480p, 720p, 1080p).');db.movieQuality[id]=quality;save();sessions.delete(msg.chat.id);return bot.sendMessage(msg.chat.id,`Quality for title ${id} set to ${quality}.`);}
if(s.mode==='force'){const parts=text.split('|').map(x=>x.trim());const chat=parts[0];const url=parts[1]||(chat.startsWith('@')?`https://t.me/${chat.slice(1)}`:null);if(!/^@[A-Za-z0-9_]{5,}$/.test(chat)&&! /^-100\d+$/.test(chat))return bot.sendMessage(msg.chat.id,'Invalid channel. Use @publicchannel or -100CHANNEL_ID|https://t.me/+INVITE_LINK.');if(url&&!/^https:\/\/t\.me\//.test(url))return bot.sendMessage(msg.chat.id,'Invite link must start with https://t.me/');if(!db.force.some(x=>(typeof x==='string'?x:x.chat)===chat))db.force.push({chat,url,label:chat});save();sessions.delete(msg.chat.id);return bot.sendMessage(msg.chat.id,`Force-join channel ${chat} saved. Make sure the bot is an administrator there.`);}
if(s.mode==='forceremove'){const before=db.force.length;db.force=db.force.filter(x=>(typeof x==='string'?x:x.chat)!==text);save();sessions.delete(msg.chat.id);return bot.sendMessage(msg.chat.id,before===db.force.length?'No matching saved channel was found.':'Force-join channel removed.');}
if(s.mode==='pricing'){if(!/^\d+$/.test(text))return bot.sendMessage(msg.chat.id,'Send a whole number.');db.price=Number(text);save();sessions.delete(msg.chat.id);return bot.sendMessage(msg.chat.id,'Price updated.');}
if(s.mode==='adminlive'){db.live.push(text);save();return bot.sendMessage(msg.chat.id,'Live movie announcement added. Send /done when finished.');}
if(s.mode==='broadcast'){let ok=0,fail=0;for(const u of db.users){try{await bot.copyMessage(u.id,msg.chat.id,msg.message_id);ok++;}catch{fail++;}}sessions.delete(msg.chat.id);return bot.sendMessage(msg.chat.id,`Broadcast complete. Delivered: ${ok}; failed: ${fail}.`);}
}catch(e){console.error('[message]',e);bot.sendMessage(msg.chat.id,'That request failed. Check the server logs.');}});
bot.onText(/^\/done$/,msg=>{if(isOwner(msg.from.id)){sessions.delete(msg.chat.id);bot.sendMessage(msg.chat.id,'Finished.');}});
bot.onText(/^\/clearforce$/,msg=>{if(isOwner(msg.from.id)){db.force=[];save();bot.sendMessage(msg.chat.id,'Force-join list cleared.');}});
startSavedBots();
bot.on('polling_error',e=>console.error('[Telegram polling]',e.message));
console.log(`[TOYIN CENEMA] Telegram bot running on Node.js polling. Owner=${ownerId||'not set'}`);
process.on('SIGINT', () => bot.stopPolling().finally(() => process.exit(0)));
process.on('SIGTERM', () => bot.stopPolling().finally(() => process.exit(0)));
