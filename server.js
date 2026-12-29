require('dotenv').config();
const express = require('express');
const axios = require('axios');
const archiver = require('archiver');
const crypto = require('crypto');
const path = require('path');
const app = express();
app.use((req, res, next) => {
  // Same-origin Mini App only: do not publish wildcard CORS access.
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline' https://telegram.org; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://image.tmdb.org; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'");
  if(req.secure)res.setHeader('Strict-Transport-Security','max-age=31536000; includeSubDomains');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '1mb' }));
function validTelegramInitData(raw){
  const token=process.env.BOT_TOKEN||''; if(!token||!raw)return false;
  try{const p=new URLSearchParams(raw),hash=p.get('hash');if(!hash)return false;p.delete('hash');const data=[...p.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join('\n');const secret=crypto.createHmac('sha256','WebAppData').update(token).digest();const expected=crypto.createHmac('sha256',secret).update(data).digest('hex');const a=Buffer.from(hash,'hex'),b=Buffer.from(expected,'hex');if(a.length!==b.length||!crypto.timingSafeEqual(a,b))return false;const authDate=Number(p.get('auth_date'));return Number.isFinite(authDate)&&Date.now()/1000-authDate<86400&&authDate<=Date.now()/1000+60;}catch{return false;}
}
function requireMiniAuth(req,res,next){if(String(process.env.REQUIRE_TELEGRAM_WEBAPP_AUTH||'true').toLowerCase()==='false')return next();const raw=req.get('X-Telegram-Init-Data');if(!validTelegramInitData(raw))return res.status(401).json({error:'Open TOYIN CENEMA from its Telegram Mini App button to continue.'});try{req.telegramUser=JSON.parse(new URLSearchParams(raw).get('user')||'{}');}catch{req.telegramUser={};}next();}
app.use(express.static(path.join(__dirname, 'public')));
const ZENTRA_BASE = (process.env.ZENTRA_API_BASE_URL || 'https://zenthra.space').replace(/\/$/, '');
const ZENTRA_KEY = process.env.ZENTRA_API_KEY || '';
const STREAM_SECRET = process.env.STREAM_TOKEN_SECRET || process.env.BOT_TOKEN_ENCRYPTION_KEY || crypto.randomBytes(32).toString('hex');
const CHAT_PATH = process.env.CHAT_DATABASE_PATH || path.join(__dirname, 'data', 'live-chat.json');
const chatMessages = [];
try { chatMessages.push(...JSON.parse(require('fs').readFileSync(CHAT_PATH, 'utf8')).slice(-300)); } catch {}
const chatRate = new Map();
const apiRate = new Map();
app.use('/api', (req,res,next)=>{const key=req.ip||req.socket.remoteAddress||'unknown',now=Date.now(),entry=apiRate.get(key)||{start:now,count:0};if(now-entry.start>60000){entry.start=now;entry.count=0;}entry.count++;apiRate.set(key,entry);if(entry.count>180)return res.status(429).json({error:'Too many requests. Please slow down.'});next();});
function saveChat(){ require('fs').mkdirSync(path.dirname(CHAT_PATH), {recursive:true}); require('fs').writeFileSync(CHAT_PATH, JSON.stringify(chatMessages.slice(-300), null, 2)); }
const streamEncryptionKey=crypto.createHash('sha256').update(STREAM_SECRET).digest();
function sealPayload(data){const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',streamEncryptionKey,iv),body=Buffer.concat([cipher.update(JSON.stringify(data),'utf8'),cipher.final()]),tag=cipher.getAuthTag();return Buffer.concat([iv,tag,body]).toString('base64url');}
function openPayload(token){const raw=Buffer.from(String(token||''),'base64url');if(raw.length<29)throw new Error('Invalid token');const iv=raw.subarray(0,12),tag=raw.subarray(12,28),body=raw.subarray(28),decipher=crypto.createDecipheriv('aes-256-gcm',streamEncryptionKey,iv);decipher.setAuthTag(tag);return JSON.parse(Buffer.concat([decipher.update(body),decipher.final()]).toString('utf8'));}
function signStream(url, disposition='inline', filename='video.mp4'){return sealPayload({url,disposition,filename,exp:Date.now()+30*60*1000});}
function signBatch(items){return sealPayload({items,exp:Date.now()+30*60*1000});}
function readBatchToken(token){const data=openPayload(token);if(data.exp<Date.now()||!Array.isArray(data.items))throw new Error('Download token expired');return data.items;}
function readStreamToken(token){const data=openPayload(token);if(data.exp<Date.now())throw new Error('Stream link expired');if(!resolveZentraUrl(data.url))throw new Error('Invalid media URL');return data;}
async function zentra(route){ const headers={Accept:'application/json'}; if(ZENTRA_KEY) headers.Authorization=`Bearer ${ZENTRA_KEY}`; const {data}=await axios.get(`${ZENTRA_BASE}${route}`,{headers,timeout:40000,maxRedirects:2}); return data; }
function qLabel(q){ return String(q.quality||q.label||q.qualityValue||'').trim(); }
function resolveZentraUrl(value){try{const u=new URL(String(value),ZENTRA_BASE),h=u.hostname.toLowerCase();if(u.protocol!=='https:'||h==='localhost'||h.endsWith('.localhost')||h.endsWith('.local')||h==='0.0.0.0'||h==='::1'||/^127\./.test(h)||/^10\./.test(h)||/^192\.168\./.test(h)||/^169\.254\./.test(h)||/^172\.(1[6-9]|2[0-9]|3[01])\./.test(h))return null;return u.toString();}catch{return null;}}
async function renewZentraUrl(value){const url=resolveZentraUrl(value);if(!url)return null;try{const u=new URL(url),marker='/api/zen/media/',at=u.pathname.indexOf(marker);if(at<0)return url;const ticket=decodeURIComponent(u.pathname.slice(at+marker.length).split('/')[0]);if(!ticket.startsWith('z1.'))return url;const headers={Accept:'application/json'};if(ZENTRA_KEY)headers.Authorization=`Bearer ${ZENTRA_KEY}`;const {data}=await axios.post(`${ZENTRA_BASE}/api/zen/media/renew`,{ticket},{headers,timeout:20000});return resolveZentraUrl(data?.url)||url;}catch{return url;}}
function normalizedQuality(q){ return {quality:qLabel(q),qualityValue:Number(q.qualityValue)||0,sizeMb:Number(q.sizeMb)||null,format:String(q.format||'mp4'),streamOnly:q.streamOnly===true}; }

const TMDB = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p/';
const KEY = process.env.TMDB_API_KEY;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const saTrending = async () => { const d=await tmdb('/trending/all/week',{page:1}); return (d.results||[]).filter(x=>['movie','tv'].includes(x.media_type)).map(shape); };
const saSearch = async q => { const d=await tmdb('/search/multi',{query:q,page:1,include_adult:false}); return (d.results||[]).filter(x=>['movie','tv'].includes(x.media_type)).map(shape); };
const tmdb = async (path, params = {}) => {
  if (!KEY) throw new Error('TMDB_API_KEY is not configured in Render environment variables.');
  for (let attempt = 0; ; attempt++) {
    try {
      const { data } = await axios.get(`${TMDB}${path}`, { params: { api_key: KEY, ...params }, timeout: 15000 });
      return data;
    } catch (error) {
      const status = error.response?.status;
      const retryable = !status || status === 429 || [500, 502, 503, 504].includes(status);
      if (!retryable || attempt >= 3) throw error;
      const retryAfter = Number(error.response?.headers?.['retry-after']);
      const delay = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 15000)
        : Math.min(1000 * (2 ** attempt) + Math.random() * 400, 15000);
      await sleep(delay);
    }
  }
};
const shape = m => ({
  id: m.id, title: m.title || m.name || 'Untitled', overview: m.overview || '',
  poster: m.poster_path ? IMG + 'w500' + m.poster_path : null,
  backdrop: m.backdrop_path ? IMG + 'original' + m.backdrop_path : null,
  rating: m.vote_average ?? null, votes: m.vote_count ?? 0,
  release_date: m.release_date || m.first_air_date || null,
  language: m.original_language || null, media_type: m.media_type || 'movie', popularity: m.popularity ?? 0
});
function fail(res, e) {
  const status = e.response?.status || 500;
  res.status(status).json({ status: 'error', error: e.response?.data?.status_message || e.message || 'Request failed' });
}

// Zentra API proxy: all upstream credentials and media URLs remain server-side.
const qualitiesHandler = async (req,res) => {
  try {
    const kind=req.query.type==='tv'?'tv':'movie', tmdbId=String(req.query.id||''), title=String(req.query.title||'').slice(0,180), year=String(req.query.year||'').slice(0,4);
    if(!/^\d{1,12}$/.test(tmdbId)) return res.status(400).json({error:'Invalid TMDB ID'});
    const playQ=new URLSearchParams({kind,tmdb:tmdbId}); if(title)playQ.set('title',title); if(year)playQ.set('year',year); if(kind==='tv'){playQ.set('se',String(Math.max(1,Number(req.query.season)||1)));playQ.set('ep',String(Math.max(1,Number(req.query.episode)||1)));}
    const play=await zentra(`/api/zen/play?${playQ}`); const subject=String(play.subject?.id||play.subjectId||'');
    if(!subject) return res.status(404).json({error:'Zentra could not find a playable source for this title.'});
    const infoQ=new URLSearchParams({kind,tmdb:tmdbId,title,subject}); if(year)infoQ.set('year',year); if(kind==='tv'){infoQ.set('se',String(Math.max(1,Number(req.query.season)||1)));infoQ.set('eps',String(Math.max(1,Number(req.query.episode)||1)));}
    const info=await zentra(`/api/zen/download-info?${infoQ}`);
    const sourceQualities=(Array.isArray(play.sources)?play.sources:[]).map(normalizedQuality).filter(q=>q.quality);
    const eps=Array.isArray(info.episodes)?info.episodes:[]; const ep=kind==='tv'?eps.find(x=>Number(x.episode)===Number(req.query.episode||1))||eps[0]:eps[0];
    const downloadQualities=(Array.isArray(ep?.qualities)?ep.qualities:[]).map(normalizedQuality).filter(q=>q.quality&&!q.streamOnly);
    const all=[...sourceQualities.map(q=>({...q,canStream:true,canDownload:false})),...downloadQualities.map(q=>({...q,canStream:sourceQualities.some(s=>s.quality===q.quality),canDownload:true}))];
    const unique=[...new Map(all.map(q=>[q.quality.toLowerCase(),q])).values()].filter(q=>q.quality);
    res.setHeader('Cache-Control','no-store'); res.json({status:'success',kind,subject,qualities:unique,downloadCount:downloadQualities.length,hasDownload:downloadQualities.length>0});
  } catch(e){ res.status(e.response?.status||502).json({error:e.response?.data?.message||e.response?.data?.code||'Zentra API could not provide available qualities.'}); }
};
app.get('/api/mini/qualities', requireMiniAuth, qualitiesHandler);
app.get('/api/web/qualities', qualitiesHandler);

const selectHandler = async (req,res)=>{
  try {
    const kind=req.query.type==='tv'?'tv':'movie', tmdbId=String(req.query.id||''), quality=String(req.query.quality||'').slice(0,20);
    if(!/^\d{1,12}$/.test(tmdbId)||!quality) return res.status(400).json({error:'Choose a valid title and quality.'});
    const p=new URLSearchParams({kind,tmdb:tmdbId}); for(const k of ['title','year'])if(req.query[k])p.set(k,String(req.query[k]).slice(0,180)); if(kind==='tv'){p.set('se',String(Math.max(1,Number(req.query.season)||1)));p.set('ep',String(Math.max(1,Number(req.query.episode)||1)));}
    const play=await zentra(`/api/zen/play?${p}`); const source=(play.sources||[]).find(x=>String(x.quality||'').toLowerCase()===quality.toLowerCase());
    let streamUrl=null; if(source?.url)streamUrl=resolveZentraUrl(source.url);
    let downloadUrl=null; const subject=String(play.subject?.id||play.subjectId||'');
    if(subject){const d=new URLSearchParams({subject,kind,quality}); if(kind==='tv'){d.set('se',String(Math.max(1,Number(req.query.season)||1)));d.set('ep',String(Math.max(1,Number(req.query.episode)||1)));} if(req.query.title)d.set('title',String(req.query.title).slice(0,180)); if(req.query.year)d.set('year',String(req.query.year)); try{const check=await zentra(`/api/zen/download/check?${d}`);if(check.available===true&&check.url)downloadUrl=resolveZentraUrl(check.url);}catch{}}
    res.setHeader('Cache-Control','no-store'); res.json({status:'success',quality,streamUrl:streamUrl?`/api/web/stream/${signStream(streamUrl,'inline')}`:null,downloadUrl:downloadUrl?`/api/web/stream/${signStream(downloadUrl,'attachment',`${tmdbId}-${quality}.mp4`)}`:null});
  }catch(e){res.status(e.response?.status||502).json({error:e.response?.data?.message||'Could not prepare this quality.'});}
};
app.get('/api/mini/select', requireMiniAuth, selectHandler);
app.get('/api/web/select', selectHandler);

const streamHandler = async (req,res)=>{
  try{const data=readStreamToken(req.params.token);const mediaUrl=await renewZentraUrl(data.url);const upstream=await axios.get(mediaUrl,{responseType:'stream',timeout:45000,maxRedirects:2,headers:{'User-Agent':'TOYIN-CENEMA/1.0',...(req.headers.range?{Range:req.headers.range}:{})}});res.status(upstream.status);for(const h of ['content-type','content-length','content-range','accept-ranges','last-modified','etag'])if(upstream.headers[h])res.setHeader(h,upstream.headers[h]);res.setHeader('Content-Disposition',`${data.disposition}; filename="${String(data.filename).replace(/[\"\r\n]/g,'')}"`);res.setHeader('Cache-Control','private, no-store');upstream.data.pipe(res);upstream.data.on('error',()=>res.destroy());}catch(e){if(!res.headersSent)res.status(410).json({error:'This media link expired or is unavailable. Select the quality again.'});}
};
app.get('/api/mini/stream/:token', streamHandler);
app.get('/api/web/stream/:token', streamHandler);

const downloadAllHandler = async(req,res)=>{
  try{const kind=req.query.type==='tv'?'tv':'movie',id=String(req.query.id||'');if(!/^\d{1,12}$/.test(id))return res.status(400).json({error:'Invalid title'});const p=new URLSearchParams({kind,tmdb:id});for(const k of ['title','year','season','episode'])if(req.query[k])p.set(k,String(req.query[k]).slice(0,180));const play=await zentra(`/api/zen/play?${p}`);const subject=String(play.subject?.id||play.subjectId||'');if(!subject)return res.status(404).json({error:'No downloadable files found.'});const q=new URLSearchParams({kind,tmdb:id,subject,title:String(req.query.title||'')});if(req.query.year)q.set('year',String(req.query.year));if(kind==='tv'){q.set('se',String(req.query.season||1));q.set('eps',String(req.query.episode||1));}const info=await zentra(`/api/zen/download-info?${q}`);const ep=kind==='tv'?(info.episodes||[]).find(x=>Number(x.episode)===Number(req.query.episode||1))||(info.episodes||[])[0]:(info.episodes||[])[0];const qualities=(ep?.qualities||[]).filter(x=>x.streamOnly!==true&&x.quality);const items=[];for(const x of qualities){const c=new URLSearchParams({subject,kind,quality:String(x.quality)});if(kind==='tv'){c.set('se',String(req.query.season||1));c.set('ep',String(req.query.episode||1));}const chk=await zentra(`/api/zen/download/check?${c}`).catch(()=>null);if(chk?.available===true&&chk.url){const url=resolveZentraUrl(chk.url);if(url)items.push({url,name:`${id}-${String(x.quality).replace(/[^a-zA-Z0-9_-]/g,'')}.mp4`});}}if(!items.length)return res.status(404).json({error:'No downloadable qualities are currently available.'});res.setHeader('Cache-Control','no-store');res.json({status:'success',downloadUrl:`/api/web/download-all/${signBatch(items)}`,count:items.length});}catch(e){res.status(e.response?.status||502).json({error:'Could not prepare all available downloads.'});}
};
app.get('/api/mini/download-all', requireMiniAuth, downloadAllHandler);
app.get('/api/web/download-all', downloadAllHandler);

app.get('/api/mini/download-all/:token', async(req,res)=>{
  let items;try{items=readBatchToken(req.params.token);}catch{return res.status(410).json({error:'This download link expired. Request it again.'});}
  const archive=archiver('zip',{zlib:{level:0}});res.setHeader('Content-Type','application/zip');res.setHeader('Content-Disposition','attachment; filename=toyin-cenema-all-qualities.zip');res.setHeader('Cache-Control','private, no-store');archive.on('error',()=>res.destroy());archive.pipe(res);
  try{for(const item of items){const mediaUrl=await renewZentraUrl(item.url);const remote=await axios.get(mediaUrl,{responseType:'stream',timeout:60000,maxRedirects:2,headers:{'User-Agent':'TOYIN-CENEMA/1.0'}});archive.append(remote.data,{name:item.name});}await archive.finalize();}catch(e){archive.destroy();if(!res.headersSent)res.status(502).end('A quality download failed.');else res.destroy();}
});
app.get('/api/web/download-all/:token', async(req,res)=>{
  let items;try{items=readBatchToken(req.params.token);}catch{return res.status(410).json({error:'This download link expired. Request it again.'});}
  const archive=archiver('zip',{zlib:{level:0}});res.setHeader('Content-Type','application/zip');res.setHeader('Content-Disposition','attachment; filename=toyin-cenema-all-qualities.zip');res.setHeader('Cache-Control','private, no-store');archive.on('error',()=>res.destroy());archive.pipe(res);
  try{for(const item of items){const mediaUrl=await renewZentraUrl(item.url);const remote=await axios.get(mediaUrl,{responseType:'stream',timeout:60000,maxRedirects:2,headers:{'User-Agent':'TOYIN-CENEMA/1.0'}});archive.append(remote.data,{name:item.name});}await archive.finalize();}catch(e){archive.destroy();if(!res.headersSent)res.status(502).end('A quality download failed.');else res.destroy();}
});

app.get('/api/chat', requireMiniAuth, (req,res)=>{const after=Number(req.query.after)||0;res.setHeader('Cache-Control','no-store');res.json({messages:chatMessages.filter(m=>m.id>after).slice(-60)});});
app.post('/api/chat', requireMiniAuth, (req,res)=>{const ip=req.ip||req.socket.remoteAddress||'unknown',now=Date.now(),last=chatRate.get(ip)||0;if(now-last<1500)return res.status(429).json({error:'Please wait before sending another message.'});const name=String(req.telegramUser?.first_name||req.telegramUser?.username||req.body?.name||'Guest').trim().slice(0,40)||'Guest',message=String(req.body?.message||'').trim().slice(0,1000);if(!message)return res.status(400).json({error:'Write a message first.'});chatRate.set(ip,now);const item={id:Date.now()*1000+Math.floor(Math.random()*1000),name,message,createdAt:new Date().toISOString()};chatMessages.push(item);while(chatMessages.length>300)chatMessages.shift();saveChat();res.status(201).json({message:item});});

app.get('/api/tv/:id/season/:season', async (req,res) => { try {const sn=Number(req.params.season);if(!Number.isInteger(sn)||sn<0)return res.status(400).json({error:'Invalid season.'});const d=await tmdb(`/tv/${encodeURIComponent(req.params.id)}/season/${sn}`);res.json({status:'success',season_number:sn,episodes:(d.episodes||[]).map((e,i)=>({id:e.id||`${req.params.id}-${sn}-${i+1}`,episode_number:e.episode_number||i+1,name:e.name||`Episode ${i+1}`,overview:e.overview||'',air_date:e.air_date||null}))});}catch(e){fail(res,e);}});

app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'TOYIN CENEMA' }));
app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
app.get('/api', (_req, res) => res.json({ api: 'TOYIN CENEMA', status: 'ok' }));
app.get('/api/latest', async (req,res) => { try { const d=await tmdb('/movie/now_playing',{page:req.query.page||1,region:req.query.region||'NG'}); res.json({status:'success',page:d.page,total_pages:d.total_pages,results:d.results.map(shape)}); } catch(e){fail(res,e);} });
app.get('/api/all', async (req,res) => { try { const d=await tmdb('/discover/movie',{page:req.query.page||1,sort_by:'popularity.desc'}); res.json({status:'success',page:d.page,total_pages:d.total_pages,results:d.results.map(shape)}); } catch(e){fail(res,e);} });
app.get('/api/trending', async (req,res) => { try { const d=await tmdb('/trending/all/week',{page:req.query.page||1}); res.json({status:'success',window:'week',results:(d.results||[]).filter(x=>['movie','tv'].includes(x.media_type)).map(shape)}); } catch(e){fail(res,e);} });
app.get('/api/search', async (req,res) => { try { const q=String(req.query.q||'').trim(); if(!q)return res.status(400).json({error:'missing ?q='}); const d=await tmdb('/search/multi',{query:q,page:req.query.page||1,include_adult:false}); const results=(d.results||[]).filter(x=>['movie','tv'].includes(x.media_type)).map(shape); res.json({status:'success',query:q,total_results:d.total_results||results.length,results}); } catch(e){fail(res,e);} });
app.get('/api/movie/:id', async (req,res) => { try { const d=await tmdb(`/movie/${encodeURIComponent(req.params.id)}`,{append_to_response:'videos,credits,external_ids,similar'}); res.json({status:'success',...shape(d),runtime:d.runtime,genres:d.genres,imdb_id:d.external_ids?.imdb_id||null,cast:(d.credits?.cast||[]).slice(0,10).map(c=>({name:c.name,character:c.character,photo:c.profile_path?IMG+'w185'+c.profile_path:null})),trailer:d.videos?.results?.find(v=>v.site==='YouTube'&&v.type==='Trailer')?.key||null,similar:(d.similar?.results||[]).slice(0,10).map(shape)}); } catch(e){fail(res,e);} });
app.get('/api/tv/:id', async (req,res) => { try { const d=await tmdb(`/tv/${encodeURIComponent(req.params.id)}`); res.json({status:'success',...shape({...d,media_type:'tv'}),seasons:(d.seasons||[]).map(s=>({season_number:s.season_number,name:s.name,episode_count:s.episode_count})),number_of_seasons:d.number_of_seasons||0}); } catch(e){fail(res,e);} });
const port=Number(process.env.PORT||3000);
if(require.main===module) app.listen(port,()=>console.log(`TOYIN CENEMA API listening on ${port}`));
module.exports={app,tmdb,shape,saTrending,saSearch};
