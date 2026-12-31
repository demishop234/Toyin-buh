const TelegramBot = require('node-telegram-bot-api');
const { apertureFeed, aperturePopularMovies, apertureSearch, apertureDetail, apertureEpisodes } = require('./server');
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const kb = rows => ({ inline_keyboard: rows });
async function editCallbackMessage(bot,q,text,options={}){const chatId=q.message?.chat?.id,messageId=q.message?.message_id;if(chatId==null||messageId==null)throw new Error('This button is no longer attached to a message. Send /start and try again.');try{if((Array.isArray(q.message.photo)&&q.message.photo.length)||q.message.caption!==undefined)return await bot.editMessageCaption(text,{chat_id:chatId,message_id:messageId,...options});return await bot.editMessageText(text,{chat_id:chatId,message_id:messageId,...options});}catch(error){if(/message is not modified/i.test(error.message||''))return;throw error;}}

function launchUserBot(record, persist) {
  const bot = new TelegramBot(record.token, { polling: true });
  const states = new Map(), catalogById = new Map();
  const callbackLocks = new Set(), startLocks = new Set();
  const ownerContactMarkup=()=>{const username=String(process.env.OWNER_USERNAME||'').trim().replace(/^@/,'').replace(/^https?:\/\/(www\.)?t\.me\//,'').replace(/\/$/,'');return username?kb([[{text:'👤 CONTACT OWNER',url:`https://t.me/${username}`}]]):undefined;};
  const sendPrivateAccess=chatId=>bot.sendMessage(chatId,'🔒 <b>PRIVATE BOT — ACCESS REQUIRED</b>\nYou do not have permission to use this bot. Contact the owner to request access.',{parse_mode:'HTML',...(ownerContactMarkup()?{reply_markup:ownerContactMarkup()}:{})});
  const allowed = id => String(id) === String(record.ownerId) || record.mode !== 'private' || (record.access || []).some(x => String(x.id) === String(id));
  const admin = id => String(id) === String(record.ownerId);
  const mini = (id,type,season=1,episode=1,action='watch') => {
    const base=(process.env.MINI_APP_URL||process.env.APP_URL||'').replace(/\/$/,'');
    if(!base) return {text:'Open player',callback_data:'missing'};
    const item=catalogById.get(String(id));const p=new URLSearchParams({id:String(id),type,slug:item?.slug||'',season:String(season),episode:String(episode),action});
    if(action==='download'){const dq=new URLSearchParams({id:String(id),type,slug:item?.slug||'',action:'download'});if(type==='tv'){dq.set('season',String(season));dq.set('episode',String(episode));}return {text:'⬇ DOWNLOAD',web_app:{url:`${base}/?${dq}`}};}return {text:'▶ WATCH',web_app:{url:`${base}/?${p}`}};
  };
  function rememberUser(user){record.users=record.users||[];const old=record.users.find(u=>String(u.id)===String(user.id));if(old){old.username=user.username||old.username||'';old.first_name=user.first_name||old.first_name||'';}else record.users.push({id:user.id,username:user.username||'',first_name:user.first_name||''});persist();}
  async function list(chatId, userId, items) {
    for(const m of items)catalogById.set(String(m.id),m);const rows=items.slice(0,7).map(m=>[{text:`🎬 ${String(m.title).slice(0,42)}`,callback_data:`title:${m.media_type}:${m.id}`}]);
    rows.push([{text:'🔥 TRENDING',callback_data:'trending'},{text:'🎬 POPULAR',callback_data:'popular'}],[{text:'🆕 LATEST',callback_data:'latest'},{text:'🔎 SEARCH',callback_data:'search'}]);
    if(admin(userId)) rows.push([{text:'⚙️ ADMIN',callback_data:'admin'}]);
    const featured=items[0],caption=`🎬 TOYIN CENEMA\n\n🔥 TRENDING: <b>${esc(featured?.title||'Featured titles')}</b>\nChoose a title below.`;const opts={parse_mode:'HTML',reply_markup:kb(rows)};
    const image=featured?.poster||featured?.poster_url||process.env.START_IMAGE;
    if(image){try{return await bot.sendPhoto(chatId,image,{caption,...opts});}catch(error){console.warn('[user bot start image]',error.message);}}
    return bot.sendMessage(chatId,caption,opts);
  }
  bot.onText(/^\/start(?:@\w+)?(?:\s|$)/, async msg => {
    const chatId=msg.chat.id;if(startLocks.has(chatId))return;startLocks.add(chatId);states.delete(chatId);
    try { rememberUser(msg.from);if(!allowed(msg.from.id)) return await sendPrivateAccess(chatId);let d=await apertureFeed('/trending',{page:1,per_page:40});if(!(d.results||[]).length)d=await aperturePopularMovies();return await list(chatId,msg.from.id,d.results||[]); }
    catch(e){console.error(`[user bot ${record.username||record.id}] /start failed`,e);try{await bot.sendMessage(chatId,`TOYIN CENEMA could not load the catalogue. ${esc(e.message)}`);}catch(sendError){console.error('[user bot start reply]',sendError.message);}}
    finally{startLocks.delete(chatId);}
  });
  bot.onText(/^\/admin$/, msg => {
    if(!admin(msg.from.id)) return;
    bot.sendMessage(msg.chat.id,`⚙️ BOT ADMIN\nMode: ${record.mode}\nUsers: ${(record.users||[]).length}\nAllowed: ${(record.access||[]).length}`,{reply_markup:kb([
      [{text:`🔐 MODE: ${record.mode.toUpperCase()} (TOGGLE)`,callback_data:'mode'}],
      [{text:'➕ ADD ACCESS',callback_data:'addaccess'},{text:'➖ REMOVE ACCESS',callback_data:'removeaccess'}],
      [{text:'👥 LIST USERS',callback_data:'users'}],
      [{text:'📋 LIST ALLOWED ACCESS',callback_data:'accesslist'}]
    ])});
  });
  bot.on('callback_query', async q => {
    const uid=q.from.id, chat=q.message?.chat?.id, data=q.data||'', lockKey=`${chat}:${q.message?.message_id||'inline'}`;
    if(chat==null){try{await bot.answerCallbackQuery(q.id);}catch{}return;}
    if(callbackLocks.has(lockKey)){try{await bot.answerCallbackQuery(q.id,{text:'Please wait for the current selection.'});}catch{}return;}callbackLocks.add(lockKey);try{await bot.answerCallbackQuery(q.id);}catch{}
    if(!allowed(uid)){callbackLocks.delete(lockKey);return sendPrivateAccess(chat);}
    try {
      if(data==='admin'&&admin(uid)) return bot.sendMessage(chat,`⚙️ BOT ADMIN\nMode: ${record.mode}\nUsers: ${(record.users||[]).length}\nAllowed: ${(record.access||[]).length}`,{reply_markup:kb([[{text:'🔐 TOGGLE PUBLIC / PRIVATE',callback_data:'mode'}],[{text:'➕ ADD ACCESS',callback_data:'addaccess'},{text:'➖ REMOVE ACCESS',callback_data:'removeaccess'}],[{text:'👥 LIST USERS',callback_data:'users'}],
      [{text:'📋 LIST ALLOWED ACCESS',callback_data:'accesslist'}]])});
      if(data==='mode'&&admin(uid)){record.mode=record.mode==='public'?'private':'public';persist();return bot.sendMessage(chat,`Bot mode changed to ${record.mode.toUpperCase()}.`);}
      if(data==='addaccess'&&admin(uid)){states.set(chat,{mode:'addaccess'});return bot.sendMessage(chat,'Send Telegram user ID to grant access.');}
      if(data==='removeaccess'&&admin(uid)){states.set(chat,{mode:'removeaccess'});return bot.sendMessage(chat,'Send Telegram user ID to revoke access.');}
      if(data==='users'&&admin(uid)){const lines=(record.users||[]).map(u=>`@${u.username||'no_username'} — ${u.first_name||''} — ID: ${u.id}`);return bot.sendMessage(chat,lines.join('\n')||'No users have used this bot yet.');}
      if(data==='accesslist'&&admin(uid)){const lines=(record.access||[]).map(x=>String(x.id));return bot.sendMessage(chat,lines.join('\n')||'No extra users currently have access.');}
      if(data==='search'){states.set(chat,{mode:'search'});return bot.sendMessage(chat,'Send a movie or TV title to search.');}
      if(data==='popular'){const d=await aperturePopularMovies();return list(chat,uid,d.results||[]);}
      if(data==='trending'){const d=await apertureFeed('/trending',{page:1,per_page:40});return list(chat,uid,d.results||[]);}
      if(data==='latest'){const d=await apertureFeed('/new-releases',{page:1,per_page:40});return list(chat,uid,d.results||[]);}
      if(data.startsWith('title:')){const [,rawType,id]=data.split(':');const item=catalogById.get(String(id));if(!item?.slug)throw new Error('Title details expired. Please reopen the catalogue.');const d=await apertureDetail(item.slug,id);const type=rawType==='tv'?'tv':'movie';const rows=[];if(type==='movie'){rows.push([mini(id,'movie',1,1,'watch')],[mini(id,'movie',1,1,'download')]);}else{let seasons=d.seasons||[];if(!seasons.length){const epData=await apertureEpisodes(item.slug);seasons=epData.seasons||[];}for(let i=0;i<seasons.length;i+=2)rows.push(seasons.slice(i,i+2).map(s=>({text:`📺 SEASON ${s.season_number} (${s.episode_count||s.episodes?.length||0})`,callback_data:`season:${id}:${s.season_number}`})));if(!seasons.length)rows.push([{text:'No seasons available',callback_data:'noop'}]);}rows.push([{text:'🔥 TRENDING',callback_data:'trending'},{text:'🔎 SEARCH',callback_data:'search'}]);return bot.sendMessage(chat,`🎬 <b>${esc(d.title||item.title)}</b>\n⭐ ${d.rating||item.rating||'N/A'}\n\n${esc(d.overview||item.overview||'')}`,{parse_mode:'HTML',reply_markup:kb(rows)});}
      if(data.startsWith('season:')){const [,id,se]=data.split(':');const item=catalogById.get(String(id));if(!item?.slug)throw new Error('Title details expired.');const d=await apertureEpisodes(item.slug);const season=(d.seasons||[]).find(x=>Number(x.season_number)===Number(se));const eps=season?.episodes||[];const rows=[];for(let i=0;i<eps.length;i++){const e=eps[i],n=Number(e.episode_number??i+1);rows.push([{text:`▶ E${String(n).padStart(2,'0')} · ${(e.name||e.title||'').slice(0,22)}`.slice(0,42),callback_data:`episode:${id}:${se}:${n}`}]);}rows.push([{text:'⬅ SERIES',callback_data:`title:tv:${id}`}]);return await editCallbackMessage(bot,q,eps.length?`SEASON ${se} · ${eps.length} EPISODES\nSelect an episode.`:`No episodes were returned for Season ${se}.`,{reply_markup:kb(rows)});}
      if(data.startsWith('episodes:')){const [,id,se]=data.split(':');const item=catalogById.get(String(id));if(!item?.slug)throw new Error('Title details expired.');const d=await apertureEpisodes(item.slug);const eps=(d.seasons||[]).find(x=>Number(x.season_number)===Number(se))?.episodes||[],rows=[];for(let i=0;i<eps.length;i++){const e=eps[i],n=Number(e.episode_number??i+1);rows.push([{text:`▶ E${String(n).padStart(2,'0')} · ${(e.name||e.title||'').slice(0,22)}`.slice(0,42),callback_data:`episode:${id}:${se}:${n}`}]);}rows.push([{text:'⬅ SERIES',callback_data:`title:tv:${id}`}]);return await editCallbackMessage(bot,q,eps.length?`SEASON ${se} · ${eps.length} EPISODES\nSelect an episode.`:`No episodes were returned for Season ${se}.`,{reply_markup:kb(rows)});}
      if(data.startsWith('episode:')){const [,id,se,ep]=data.split(':');const item=catalogById.get(String(id));if(!item?.slug)throw new Error('Title details expired.');const d=await apertureEpisodes(item.slug);const season=(d.seasons||[]).find(x=>Number(x.season_number)===Number(se));const e=(season?.episodes||[]).find((x,i)=>Number(x.episode_number??i+1)===Number(ep));if(!e)throw new Error(`Episode ${ep} of Season ${se} could not be found.`);const rows=[[mini(id,'tv',se,ep,'watch')],[mini(id,'tv',se,ep,'download')],[{text:'⬅ EPS',callback_data:`episodes:${id}:${se}`}],[{text:'⬅ SERIES',callback_data:`title:tv:${id}`}]];return await editCallbackMessage(bot,q,`📺 <b>${esc(e.name||e.title||`Episode ${ep}`)}</b>\nSeason ${se} • Episode ${ep}`,{parse_mode:'HTML',reply_markup:kb(rows)});}
      if(data.startsWith('download:')){const [,id,type,se,ep]=data.split(':');const base=(process.env.MINI_APP_URL||process.env.APP_URL||'').replace(/\/$/,'');if(!base)return bot.sendMessage(chat,'TOYIN CENEMA player is not configured yet.');const q=new URLSearchParams({id:String(id),type,action:'download'});if(type==='tv'){q.set('season',String(se||1));q.set('episode',String(ep||1));}return bot.sendMessage(chat,'Opening the selected title in TOYIN CENEMA download mode.',{reply_markup:kb([[{text:'⬇️ OPEN DOWNLOAD',web_app:{url:`${base}/?${q}`}}]])});}
      if(data==='missing')return bot.sendMessage(chat,'Set MINI_APP_URL in the hosting environment.');
    } catch(e){console.error(`[user bot ${record.username||record.id}] callback ${data} failed`,e);try{await bot.sendMessage(chat,`That selection could not be loaded. ${esc(e.message)}`);}catch(sendError){console.error('[user bot callback reply]',sendError.message);}}
    finally{callbackLocks.delete(lockKey);}
  });
  bot.on('message',async msg=>{
    if(!msg.text||msg.text.startsWith('/'))return;
    const id=msg.from.id,chat=msg.chat.id;
    if(!allowed(id))return;
    rememberUser(msg.from);
    const s=states.get(chat);if(!s)return;
    const value=msg.text.trim();
    if(!admin(id))return;
    if(s.mode==='addaccess'||s.mode==='removeaccess'){
      if(!/^\d+$/.test(value))return bot.sendMessage(chat,'Send a numeric Telegram user ID.');
      record.access=record.access||[];
      if(s.mode==='addaccess'&&!record.access.some(x=>String(x.id)===value))record.access.push({id:value});
      if(s.mode==='removeaccess')record.access=record.access.filter(x=>String(x.id)!==value);
      states.delete(chat);persist();return bot.sendMessage(chat,s.mode==='addaccess'?'Access granted.':'Access revoked.');
    }
    if(s.mode==='search'){
      states.delete(chat);try{const result=await apertureSearch(value);return list(chat,id,result.results||[]);}catch(e){return bot.sendMessage(chat,`Search failed: ${esc(e.message)}`);}
    }
  });
  bot.on('polling_error',e=>{const code=e.response?.body?.error_code;if(code===409){console.error(`[user bot ${record.username||record.id}] polling conflict: another process is using this token; stopping this poller.`);bot.stopPolling().catch(err=>console.error('[user bot polling stop]',err.message));return;}console.error(`[user bot ${record.username||record.id}]`,e.message);});
  return bot;
}
module.exports={launchUserBot};
