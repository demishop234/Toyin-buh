const TelegramBot = require('node-telegram-bot-api');
const { tmdb, shape, saTrending, saSearch, tmdbTrending } = require('./server');
const esc = s => String(s ?? '').replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]));
const kb = rows => ({ inline_keyboard: rows });
async function editCallbackMessage(bot,q,text,options={}){const chatId=q.message?.chat?.id,messageId=q.message?.message_id;if(chatId==null||messageId==null)return bot.sendMessage(chatId,text,options);try{if(Array.isArray(q.message.photo)&&q.message.photo.length)return await bot.editMessageCaption(text,{chat_id:chatId,message_id:messageId,...options});return await bot.editMessageText(text,{chat_id:chatId,message_id:messageId,...options});}catch(error){if(/message is not modified/i.test(error.message||''))return;return bot.sendMessage(chatId,text,options);}}

function launchUserBot(record, persist) {
  const bot = new TelegramBot(record.token, { polling: true });
  const states = new Map();
  const callbackLocks = new Set(), startLocks = new Set();
  const ownerContactMarkup=()=>{const username=String(process.env.OWNER_USERNAME||'').trim().replace(/^@/,'').replace(/^https?:\/\/(www\.)?t\.me\//,'').replace(/\/$/,'');return username?kb([[{text:'👤 CONTACT OWNER',url:`https://t.me/${username}`}]]):undefined;};
  const sendPrivateAccess=chatId=>bot.sendMessage(chatId,'🔒 <b>PRIVATE BOT — ACCESS REQUIRED</b>\nYou do not have permission to use this bot. Contact the owner to request access.',{parse_mode:'HTML',...(ownerContactMarkup()?{reply_markup:ownerContactMarkup()}:{})});
  const allowed = id => String(id) === String(record.ownerId) || record.mode !== 'private' || (record.access || []).some(x => String(x.id) === String(id));
  const admin = id => String(id) === String(record.ownerId);
  const mini = (id,type,season=1,episode=1,action='watch') => {
    const base=(process.env.MINI_APP_URL||process.env.APP_URL||'').replace(/\/$/,'');
    if(!base) return {text:'Open player',callback_data:'missing'};
    const p=new URLSearchParams({id:String(id),type,season:String(season),episode:String(episode),action});
    if(action==='download'){const dq=new URLSearchParams({id:String(id),type,action:'download'});if(type==='tv'){dq.set('season',String(season));dq.set('episode',String(episode));}return {text:'⬇️ DOWNLOAD',web_app:{url:`${base}/?${dq}`}};}return {text:'▶️ WATCH',web_app:{url:`${base}/?${p}`}};
  };
  function rememberUser(user){record.users=record.users||[];const old=record.users.find(u=>String(u.id)===String(user.id));if(old){old.username=user.username||old.username||'';old.first_name=user.first_name||old.first_name||'';}else record.users.push({id:user.id,username:user.username||'',first_name:user.first_name||''});persist();}
  async function list(chatId, userId, items) {
    const rows=items.slice(0,15).map(m=>[{text:`🎬 ${String(m.title).slice(0,48)}`,callback_data:`title:${m.media_type}:${m.id}`}]);
    rows.push([{text:'🔎 SEARCH',callback_data:'search'},{text:'🔥 TRENDING',callback_data:'trending'}]);
    if(admin(userId)) rows.push([{text:'⚙️ BOT ADMIN',callback_data:'admin'}]);
    await bot.sendMessage(chatId,'🎬 TOYIN CENEMA\nChoose a title:',{reply_markup:kb(rows)});
  }
  bot.onText(/^\/start(?:@\w+)?(?:\s|$)/, async msg => {
    const chatId=msg.chat.id;if(startLocks.has(chatId))return;startLocks.add(chatId);states.delete(chatId);
    try { rememberUser(msg.from);if(!allowed(msg.from.id)) return await sendPrivateAccess(chatId);let items;try{items=await saTrending();}catch(primary){console.warn(`[user bot ${record.username||record.id}] primary catalogue failed:`,primary.message);items=await tmdbTrending();}return await list(chatId,msg.from.id,items); }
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
    const uid=q.from.id, chat=q.message?.chat?.id, data=q.data||'';
    try{await bot.answerCallbackQuery(q.id);}catch{}
    if(chat==null||callbackLocks.has(chat))return;callbackLocks.add(chat);
    if(!allowed(uid)){callbackLocks.delete(chat);return sendPrivateAccess(chat);}
    try {
      if(data==='admin'&&admin(uid)) return bot.sendMessage(chat,`⚙️ BOT ADMIN\nMode: ${record.mode}\nUsers: ${(record.users||[]).length}\nAllowed: ${(record.access||[]).length}`,{reply_markup:kb([[{text:'🔐 TOGGLE PUBLIC / PRIVATE',callback_data:'mode'}],[{text:'➕ ADD ACCESS',callback_data:'addaccess'},{text:'➖ REMOVE ACCESS',callback_data:'removeaccess'}],[{text:'👥 LIST USERS',callback_data:'users'}],
      [{text:'📋 LIST ALLOWED ACCESS',callback_data:'accesslist'}]])});
      if(data==='mode'&&admin(uid)){record.mode=record.mode==='public'?'private':'public';persist();return bot.sendMessage(chat,`Bot mode changed to ${record.mode.toUpperCase()}.`);}
      if(data==='addaccess'&&admin(uid)){states.set(chat,{mode:'addaccess'});return bot.sendMessage(chat,'Send Telegram user ID to grant access.');}
      if(data==='removeaccess'&&admin(uid)){states.set(chat,{mode:'removeaccess'});return bot.sendMessage(chat,'Send Telegram user ID to revoke access.');}
      if(data==='users'&&admin(uid)){const lines=(record.users||[]).map(u=>`@${u.username||'no_username'} — ${u.first_name||''} — ID: ${u.id}`);return bot.sendMessage(chat,lines.join('\n')||'No users have used this bot yet.');}
      if(data==='accesslist'&&admin(uid)){const lines=(record.access||[]).map(x=>String(x.id));return bot.sendMessage(chat,lines.join('\n')||'No extra users currently have access.');}
      if(data==='search'){states.set(chat,{mode:'search'});return bot.sendMessage(chat,'Send a movie or TV title to search.');}
      if(data==='trending'){const items=await saTrending();return list(chat,uid,items);}
      if(data.startsWith('title:')){const [,type,id]=data.split(':');const d=await tmdb(`/${type==='tv'?'tv':'movie'}/${id}`);const rows=[];const base=(process.env.MINI_APP_URL||process.env.APP_URL||'').replace(/\/$/,'');if(type!=='tv'){rows.push([mini(id,type,1,1,'watch'),mini(id,type,1,1,'download')]);rows.push([base?{text:'⏱ LIVE PLAYBACK TIME',web_app:{url:`${base}/?id=${id}&type=${type}&action=watch`}}:{text:'⏱ LIVE PLAYBACK TIME',callback_data:'missing'}]);}rows.push([{text:'🔥 TRENDING',callback_data:'trending'},{text:'🔎 SEARCH',callback_data:'search'}]);if(type==='tv'){const ss=(d.seasons||[]).filter(s=>s.season_number>0);for(let i=0;i<ss.length;i+=2)rows.push(ss.slice(i,i+2).map(s=>({text:`Season ${s.season_number}`,callback_data:`season:${id}:${s.season_number}`})));}return bot.sendMessage(chat,`🎬 ${esc(d.title||d.name)}\n⭐ ${d.vote_average||'N/A'}\n\n${esc(d.overview||'')}`,{parse_mode:'HTML',reply_markup:kb(rows)});}
      if(data.startsWith('season:')){const [,id,se]=data.split(':');if(!/^\d+$/.test(id||'')||!/^\d+$/.test(se||''))throw new Error('Invalid season selection.');const d=await tmdb(`/tv/${id}/season/${se}`);const eps=Array.isArray(d.episodes)?d.episodes:[];const rows=[[{text:`VIEW EPISODES (${eps.length})`,callback_data:`episodes:${id}:${se}`}],[{text:'⬅️ BACK TO SEASONS',callback_data:`title:tv:${id}`}]];return editCallbackMessage(bot,q,`SEASON ${se}`,{reply_markup:kb(rows)});}if(data.startsWith('episodes:')){const [,id,se]=data.split(':');if(!/^\d+$/.test(id||'')||!/^\d+$/.test(se||''))throw new Error('Invalid season selection.');const d=await tmdb(`/tv/${id}/season/${se}`);const eps=Array.isArray(d.episodes)?d.episodes:[],rows=[];for(let i=0;i<eps.length;i+=4){const chunk=eps.slice(i,i+4).map(e=>Number(e.episode_number)).filter(n=>Number.isInteger(n)&&n>0).map(n=>({text:`EP ${String(n).padStart(2,'0')}`,callback_data:`episode:${id}:${se}:${n}`}));if(chunk.length)rows.push(chunk);}rows.push([{text:'⬅️ BACK TO SEASON',callback_data:`season:${id}:${se}`}]);return editCallbackMessage(bot,q,`SEASON ${se} · EPISODES`,{reply_markup:kb(rows)});}
      if(data.startsWith('episode:')){const [,id,se,ep]=data.split(':');if(!/^\d+$/.test(id||'')||!/^\d+$/.test(se||'')||!/^\d+$/.test(ep||''))throw new Error('Invalid episode selection.');let d=null;try{const season=await tmdb(`/tv/${id}/season/${se}`);d=(season.episodes||[]).find(x=>Number(x.episode_number)===Number(ep))||null;}catch(e){console.warn('[user bot episode season lookup]',e.message);}if(!d)d=await tmdb(`/tv/${id}/season/${se}/episode/${ep}`);let tvInfo={videos:{results:[]}};try{tvInfo=await tmdb(`/tv/${id}`,{append_to_response:'videos'});}catch(e){console.warn('[user bot episode metadata]',e.message);}const trailer=tvInfo.videos?.results?.find(x=>x.site==='YouTube'&&x.type==='Trailer');const base=(process.env.MINI_APP_URL||process.env.APP_URL||'').replace(/\/$/,'');const rows=[];if(trailer)rows.push([{text:'WATCH TRAILER',url:`https://www.youtube.com/watch?v=${trailer.key}`}]);rows.push([mini(id,'tv',se,ep,'watch'),mini(id,'tv',se,ep,'download')]);rows.push([base?{text:'⏱ LIVE PLAYBACK TIME',web_app:{url:`${base}/?id=${id}&type=tv&season=${se}&episode=${ep}&action=watch`}}:{text:'⏱ LIVE PLAYBACK TIME',callback_data:'missing'}],[{text:'⬅️ EPISODES',callback_data:`episodes:${id}:${se}`}]);return editCallbackMessage(bot,q,`📺 ${esc(d.name||d.title||`Season ${se} • Episode ${ep}`)}`,{reply_markup:kb(rows)});}
      if(data.startsWith('download:')){const [,id,type,se,ep]=data.split(':');const base=(process.env.MINI_APP_URL||process.env.APP_URL||'').replace(/\/$/,'');if(!base)return bot.sendMessage(chat,'TOYIN CENEMA player is not configured yet.');const q=new URLSearchParams({id:String(id),type,action:'download'});if(type==='tv'){q.set('season',String(se||1));q.set('episode',String(ep||1));}return bot.sendMessage(chat,'Opening the selected title in TOYIN CENEMA download mode.',{reply_markup:kb([[{text:'⬇️ OPEN DOWNLOAD',web_app:{url:`${base}/?${q}`}}]])});}
      if(data==='missing')return bot.sendMessage(chat,'Set MINI_APP_URL in the hosting environment.');
    } catch(e){console.error(`[user bot ${record.username||record.id}] callback ${data} failed`,e);try{await bot.sendMessage(chat,`That selection could not be loaded. ${esc(e.message)}`);}catch(sendError){console.error('[user bot callback reply]',sendError.message);}}
    finally{callbackLocks.delete(chat);}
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
      states.delete(chat);try{const items=await saSearch(value);return list(chat,id,items);}catch(e){return bot.sendMessage(chat,`Search failed: ${esc(e.message)}`);}
    }
  });
  bot.on('polling_error',e=>{const code=e.response?.body?.error_code;if(code===409){console.error(`[user bot ${record.username||record.id}] polling conflict: another process is using this token; stopping this poller.`);bot.stopPolling().catch(err=>console.error('[user bot polling stop]',err.message));return;}console.error(`[user bot ${record.username||record.id}]`,e.message);});
  return bot;
}
module.exports={launchUserBot};
