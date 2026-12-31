require('dotenv').config();
const express = require('express');
const axios = require('axios');
const path = require('path');
const app = express();
app.use((req,res,next)=>{
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Methods','GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Content-Type,Range');
  res.setHeader('Access-Control-Expose-Headers','Content-Length,Content-Range,Accept-Ranges,Content-Disposition');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','strict-origin-when-cross-origin');
  if(req.method==='OPTIONS')return res.sendStatus(204);
  next();
});
app.use(express.json({limit:'1mb'}));
app.use(express.static(path.join(__dirname,'public')));
function fail(res,e){const status=e.response?.status||500;res.status(status).json({status:'error',error:e.response?.data?.message||e.response?.data?.error||e.message||'Request failed'});}

// Movie Box Aperture is the only catalogue, metadata, episode and stream provider.
const APERTURE_BASE = (process.env.APERTURE_API_BASE_URL || 'https://movie-box-aperture-production.up.railway.app').replace(/\/$/, '');
const apertureGet = async (route, params = {}) => {
  const { data } = await axios.get(`${APERTURE_BASE}${route}`, { params: { nsfw: 'false', ...params }, timeout: 25000, headers: { Accept: 'application/json' } });
  return data;
};
const unwrapPayload = value => {
  let current=value, merged={};
  for(let i=0;i<6 && current && typeof current==='object' && !Array.isArray(current);i++){
    merged={...merged,...current};
    const next=['data','result','subject','detail','item'].map(k=>current[k]).find(v=>v && typeof v==='object' && !Array.isArray(v));
    if(!next)break;
    current=next;
  }
  return current && typeof current==='object' && !Array.isArray(current) ? merged : current;
};
const apertureType = item => [2].includes(Number(item?.subject_type ?? item?.subjectType)) || item?.media_type==='tv' ? 'tv' : 'movie';
const apertureItem = item => {
  const x=unwrapPayload(item)||{};
  const id=x.subject_id ?? x.subjectId ?? x.id ?? x.subject?.subject_id ?? '';
  const release=x.release_date ?? x.releaseDate ?? x.releaseTime ?? x.release_time ?? x.release ?? x.year ?? null;
  const rating=x.rating ?? x.score ?? x.imdb_rating ?? x.imdbRating ?? x.imdb_rate ?? x.imdbRate ?? x.imdb_score ?? x.imdbScore ?? x.vote_average ?? x.voteAverage ?? x.imdb?.rating ?? x.imdb?.rate ?? x.rate ?? null;
  const genre=x.genre ?? x.genres ?? '';
  return {
    id:String(id), subject_id:String(id), slug:String(x.slug ?? x.detail_path ?? x.detailPath ?? x.url_slug ?? ''),
    title:x.title || x.name || x.subject_title || x.subjectName || '',
    media_type:apertureType(x), subject_type:x.subject_type ?? x.subjectType ?? null,
    poster:x.poster_url || x.posterUrl || x.cover_url || x.cover || x.poster || x.image || x.thumbnail || null,
    backdrop:x.backdrop_url || x.backdropUrl || x.backdrop || x.landscape_url || null,
    overview:x.description || x.overview || x.synopsis || '',
    rating:rating==null || rating==='' || !Number.isFinite(Number.parseFloat(rating)) ? null : Number.parseFloat(rating),
    release_date:typeof release==='number' ? `${release}-01-01` : (String(release||'').match(/^\d{4}$/)?`${release}-01-01`:release),
    year:x.year || (release ? String(release).slice(0,4) : ''),
    genre:Array.isArray(genre)?genre.join(', '):String(genre||''), badge:x.badge || '', is_nsfw:x.is_nsfw===true
  };
};
const apertureItems = data => {
  const root=unwrapPayload(data);
  const candidate = Array.isArray(data) ? data : (data?.items || data?.results || data?.subjects || data?.list || data?.data?.items || data?.data?.results || root?.items || root?.results || root?.subjects || root?.list || []);
  const raw = Array.isArray(candidate) ? candidate : (candidate?.items || candidate?.results || []);
  return raw.map(apertureItem).filter(x=>x.id && x.slug && x.title && !x.is_nsfw);
};
const apertureHome = async () => {
  const d = await apertureGet('/home');
  return { status: 'success', sections: (d.sections || []).map((s,i) => ({ id: String(s.section || `section-${i}`).toLowerCase().replace(/[^a-z0-9]+/g,'-'), title: s.section || 'Discover', results: apertureItems(s) })) };
};
const apertureFeed = async (route, params = {}) => { const d = await apertureGet(route, params); return { status:'success', page:Number(d.page||1), total_pages:Number(d.total_pages||1), results:apertureItems(d) }; };
const apertureSearch = async q => { const d = await apertureGet('/search', { q, page:1, per_page:40 }); return { status:'success', query:q, results:apertureItems(d), total_results:Number(d.total||d.total_results||0) }; };
const apertureDetail = async (slug, subjectId='') => {
  if (!/^[a-zA-Z0-9_-]{1,180}$/.test(String(slug||''))) throw new Error('Invalid Aperture title slug.');
  const response=await apertureGet(`/detail/${encodeURIComponent(slug)}`);
  const raw=unwrapPayload(response)||{};
  const base=apertureItem(raw);
  const seasonsRaw=raw.seasons || raw.season_list || response?.seasons || [];
  const seasons=(Array.isArray(seasonsRaw)?seasonsRaw:[]).map((x,i)=>{
    const n=Number(x.season_number ?? x.seasonNumber ?? x.se ?? x.number ?? (i+1));
    const eps=x.episodes || x.items || x.results || [];
    return {season_number:n,name:x.name || x.title || `Season ${n}`,episode_count:Number(x.episode_count ?? x.episodeCount ?? x.max_ep ?? x.maxEp ?? eps.length ?? 0),episodes:Array.isArray(eps)?eps:[]};
  }).filter(x=>Number.isFinite(x.season_number));
  const listText=value=>Array.isArray(value)?value.map(x=>typeof x==='string'?x:(x?.name||x?.title||'')).filter(Boolean).join(', '):String(value||'');
  return {status:'success',...base,id:base.id||String(subjectId||''),subject_id:base.subject_id||String(subjectId||''),slug:base.slug||String(slug),title:base.title||'',overview:base.overview||'',seasons,year:raw.year||base.year||'',genre:listText(raw.genre||raw.genres||base.genre),country:listText(raw.country||raw.countries),language:listText(raw.language||raw.languages),duration:raw.duration||raw.runtime||raw.duration_text||'',content_rating:raw.content_rating||raw.contentRating||raw.rating_label||'',director:listText(raw.director||raw.directors),cast:listText(raw.cast||raw.actors||raw.stars),status_label:raw.status_label||raw.status||'',total_episodes:raw.total_episodes||raw.totalEpisodes||raw.episode_count||null,raw:response};
};
const apertureEpisodes = async slug => {
  if (!/^[a-zA-Z0-9_-]{1,180}$/.test(String(slug||''))) throw new Error('Invalid Aperture title slug.');
  const response=await apertureGet(`/detail/${encodeURIComponent(slug)}/episodes`);
  const d=unwrapPayload(response)||{};
  const normalizeEpisode=(e,j,seasonNo)=>({id:String(e.id ?? e.episode_id ?? e.episodeId ?? `${seasonNo}-${j+1}`),episode_number:Number(e.episode_number ?? e.episodeNumber ?? e.ep ?? e.number ?? j+1),season_number:Number(e.season_number ?? e.seasonNumber ?? e.se ?? seasonNo),name:e.name || e.title || e.episode_name || e.episodeName || `Episode ${j+1}`,overview:e.description || e.overview || '',air_date:e.air_date || e.release_date || e.airDate || null});
  const rawSeasons=d.seasons || d.season_list || d.episodes_by_season || response?.seasons || [];
  let seasons=Array.isArray(rawSeasons)?rawSeasons.map((x,i)=>{
    const n=Number(x.season_number ?? x.seasonNumber ?? x.se ?? x.number ?? (i+1));
    const eps=x.episodes || x.items || x.results || x.list || [];
    return {season_number:n,name:x.name || x.title || `Season ${n}`,episode_count:Number(x.episode_count ?? x.episodeCount ?? x.max_ep ?? x.maxEp ?? eps.length ?? 0),episodes:Array.isArray(eps)?eps.map((e,j)=>normalizeEpisode(e,j,n)):[]};
  }):[];
  const flat=d.episodes || d.items || d.results || d.list || (Array.isArray(d)?d:[]);
  if(!seasons.some(s=>s.episodes.length) && Array.isArray(flat) && flat.length){
    const grouped=new Map();for(const [i,e] of flat.entries()){const n=Number(e.season_number ?? e.seasonNumber ?? e.se ?? 1);if(!grouped.has(n))grouped.set(n,[]);grouped.get(n).push(normalizeEpisode(e,i,n));}
    seasons=[...grouped.entries()].map(([n,episodes])=>({season_number:n,name:`Season ${n}`,episode_count:episodes.length,episodes}));
  }
  return {status:'success',seasons,episodes:seasons.flatMap(x=>x.episodes),raw:response};
};
const apertureStream = async ({subject_id, slug, season=0, episode=0}) => {
  if (!/^\d{5,30}$/.test(String(subject_id||''))) throw new Error('Invalid Aperture subject ID.');
  if (!/^[a-zA-Z0-9_-]{1,180}$/.test(String(slug||''))) throw new Error('Invalid Aperture title slug.');
  const response=await apertureGet(`/api/stream/${encodeURIComponent(subject_id)}`,{detail_path:slug,se:Number(season)||0,ep:Number(episode)||0});
  const d=unwrapPayload(response)||{};
  const sourceUrl=x=>typeof x==='string' && /^https:\/\//i.test(x) ? x : x && (x.url||x.src||x.link||x.file||x.play_url||x.playUrl||x.resource_url||x.resourceUrl||x.video_url||x.videoUrl||x.download_url||x.downloadUrl||x.stream_url||x.streamUrl||x.file_url||x.fileUrl||x.master_url||x.masterUrl||x.m3u8_url||x.m3u8Url||x.mpd_url||x.mpdUrl);
  const qualityOf=(x,hint='')=>typeof x==='object'&&x ? (x.quality||x.resolution||x.res||x.label||x.name||x.definition||x.height||hint||'') : hint;
  const found=[],seen=new Set();
  const add=(value,hint='')=>{const url=sourceUrl(value);if(!url||!/^https:\/\//i.test(String(url)))return;const item=typeof value==='object'&&value?{...value}:{};item.url=String(url);item.quality=String(qualityOf(value,hint));item.format=item.format||item.type||item.container||item.mime_type||item.mimeType||(/\.m3u8(?:$|\?)/i.test(item.url)?'HLS':/\.mpd(?:$|\?)/i.test(item.url)?'DASH':/\.mp4(?:$|\?)/i.test(item.url)?'MP4':'');const key=item.url+'|'+item.quality;if(!seen.has(key)){seen.add(key);found.push(item);}};
  const walk=(value,depth=0,hint='')=>{
    if(value==null||depth>9)return;
    if(typeof value==='string'){if(/^https:\/\//i.test(value))add(value,hint);return;}
    if(Array.isArray(value)){for(const item of value)walk(item,depth+1,hint);return;}
    if(typeof value!=='object')return;
    if(sourceUrl(value))add(value,hint);
    for(const [key,child] of Object.entries(value)){
      const lower=key.toLowerCase();
      if(['headers','captions','subtitles','cast','episodes'].includes(lower))continue;
      const nextHint=/^(\d{3,4}p?|4k|uhd)$/i.test(key)?key:hint;
      if(child&&typeof child==='object')walk(child,depth+1,nextHint);
      else if(typeof child==='string' && /^https:\/\//i.test(child) && /(url|source|stream|video|file|hls|dash|mp4|m3u8|mpd)/i.test(key))add(child,nextHint||key);
    }
  };
  walk(response);
  const headers=d.headers||response?.headers||{};
  return {...d,has_resource:d.has_resource??response?.has_resource??found.length>0,sources:found,referer:d.referer||response?.referer||headers.Referer||headers.referer||APERTURE_BASE,raw:response};
};
const apertureProbeQualities = async ({subject_id,slug,season=0,episode=0}) => {
  if (!/^\d{5,30}$/.test(String(subject_id||'')) || !/^[a-zA-Z0-9_-]{1,180}$/.test(String(slug||''))) return [];
  const checks=await Promise.all([1080,720,480].map(async quality=>{
    let upstream;
    try {
      upstream=await axios.get(`${APERTURE_BASE}/api/stream/${encodeURIComponent(subject_id)}/proxy`,{params:{detail_path:slug,quality:String(quality),se:Number(season)||0,ep:Number(episode)||0,nsfw:'false'},responseType:'stream',timeout:18000,validateStatus:status=>status===200||status===206,headers:{Accept:'video/*,application/octet-stream;q=0.9,*/*;q=0.1',Range:'bytes=0-0','User-Agent':'Mozilla/5.0 (compatible; TOYIN-CENEMA/1.0)'}});
      const type=String(upstream.headers?.['content-type']||'').toLowerCase();
      const valid=!/application\/(json|problem\+json)|text\/html/.test(type) && (/video\//.test(type)||/octet-stream/.test(type)||upstream.status===206);
      return valid?`${quality}p`:null;
    } catch { return null; }
    finally { upstream?.data?.destroy?.(); }
  }));
  return checks.filter(Boolean);
};
const apertureQualities = async params => {
  const d=await apertureStream(params);
  const qualities=new Set();
  const rank=value=>{const x=String(value||'').toLowerCase();if(x==='4k'||x==='uhd')return 2160;const n=Number.parseInt(x)||0;return n>=1&&n<=8?n*360:n;};
  for(const source of d.sources||[]){
    const match=String(source.quality||source.resolution||source.res||source.label||source.name||'').match(/\d{3,4}/)?.[0];
    if(!match)continue;
    const q=String(rank(match))+'p';
    const mp4=/mp4/i.test(String(source.format||''))||/\.mp4(?:$|\?)/i.test(String(source.url||''));
    if(['360p','480p','720p','1080p'].includes(q)&&(q!=='360p'||mp4))qualities.add(q);
  }
  if(!qualities.size&&d.has_resource)for(const q of await apertureProbeQualities(params))qualities.add(q);
  return [...qualities].sort((a,b)=>Number.parseInt(b)-Number.parseInt(a));
};
const aperturePopularMovies = async () => {
  const home = await apertureHome();
  const section = home.sections.find(s => /popular\s*movie/i.test(s.title));
  const sectionMovies=(section?.results||[]).filter(x=>x.media_type==='movie');
  if (sectionMovies.length) return {status:'success',page:1,total_pages:1,results:sectionMovies};
  const result=await apertureFeed('/movies/popular',{page:1,per_page:40});
  result.results=(result.results||[]).filter(x=>x.media_type==='movie');
  return result;
};
app.get('/api/catalog/home', async (_req,res)=>{try{res.json(await apertureHome());}catch(e){fail(res,e);}});
app.get('/api/catalog/trending', async (_req,res)=>{try{res.json(await aperturePopularMovies());}catch(e){fail(res,e);}});
app.get('/api/catalog/latest', async (req,res)=>{try{res.json(await apertureFeed('/new-releases',{page:req.query.page||1,per_page:req.query.per_page||40}));}catch(e){fail(res,e);}});
app.get('/api/catalog/movies', async (req,res)=>{try{res.json(await apertureFeed('/movies',{page:req.query.page||1,per_page:req.query.per_page||40,sort:req.query.sort||'HOT'}));}catch(e){fail(res,e);}});
app.get('/api/catalog/popular-movies', async (_req,res)=>{try{res.json(await aperturePopularMovies());}catch(e){fail(res,e);}});
app.get('/api/catalog/series', async (req,res)=>{try{res.json(await apertureFeed('/tv-series',{page:req.query.page||1,per_page:req.query.per_page||40}));}catch(e){fail(res,e);}});
app.get('/api/catalog/anime', async (req,res)=>{try{res.json(await apertureFeed('/anime',{page:req.query.page||1,per_page:req.query.per_page||40}));}catch(e){fail(res,e);}});
app.get('/api/catalog/anime/series', async (req,res)=>{try{res.json(await apertureFeed('/anime/series',{page:req.query.page||1,per_page:req.query.per_page||40}));}catch(e){fail(res,e);}});
app.get('/api/catalog/anime/movies', async (req,res)=>{try{res.json(await apertureFeed('/anime/movies',{page:req.query.page||1,per_page:req.query.per_page||40}));}catch(e){fail(res,e);}});
app.get('/api/catalog/anime/trending', async (req,res)=>{try{res.json(await apertureFeed('/anime/trending',{page:req.query.page||1,per_page:req.query.per_page||40}));}catch(e){fail(res,e);}});
app.get('/api/catalog/anime/new', async (req,res)=>{try{res.json(await apertureFeed('/anime/new',{page:req.query.page||1,per_page:req.query.per_page||40}));}catch(e){fail(res,e);}});
app.get('/api/catalog/anime/search', async (req,res)=>{try{res.json(await apertureFeed('/anime/search',{q:String(req.query.q||''),page:req.query.page||1,per_page:req.query.per_page||40}));}catch(e){fail(res,e);}});
app.get('/api/catalog/dramas/kdrama', async (req,res)=>{try{res.json(await apertureFeed('/dramas/kdrama',{page:req.query.page||1,per_page:req.query.per_page||40}));}catch(e){fail(res,e);}});
app.get('/api/catalog/dramas/cdrama', async (req,res)=>{try{res.json(await apertureFeed('/dramas/cdrama',{page:req.query.page||1,per_page:req.query.per_page||40}));}catch(e){fail(res,e);}});
app.get('/api/catalog/short-tv', async (req,res)=>{try{res.json(await apertureFeed('/short-tv',{page:req.query.page||1,per_page:req.query.per_page||40}));}catch(e){fail(res,e);}});
app.get('/api/catalog/music', async (req,res)=>{try{res.json(await apertureFeed('/music',{q:req.query.q||'music',page:req.query.page||1,per_page:req.query.per_page||40}));}catch(e){fail(res,e);}});
app.get('/api/catalog/documentaries', async (req,res)=>{try{res.json(await apertureFeed('/documentaries',{page:req.query.page||1,per_page:req.query.per_page||40}));}catch(e){fail(res,e);}});
app.get('/api/catalog/sports', async (req,res)=>{try{res.json(await apertureFeed('/sports',{page:req.query.page||1,per_page:req.query.per_page||40}));}catch(e){fail(res,e);}});
app.get('/api/catalog/coming-soon', async (req,res)=>{try{res.json(await apertureFeed('/coming-soon',{page:req.query.page||1,per_page:req.query.per_page||40}));}catch(e){fail(res,e);}});
app.get('/api/catalog/discover', async (req,res)=>{try{const params={};for(const k of ['category','sort','genre','country','year','language','page','per_page'])if(req.query[k]!=null)params[k]=req.query[k];res.json(await apertureFeed('/discover',params));}catch(e){fail(res,e);}});
app.get('/api/catalog/genres', async (_req,res)=>{try{res.json(await apertureGet('/genres'));}catch(e){fail(res,e);}});
app.get('/api/catalog/sections', async (_req,res)=>{try{res.json(await apertureGet('/sections'));}catch(e){fail(res,e);}});
app.get('/api/catalog/browse/:section', async (req,res)=>{try{res.json(await apertureFeed(`/browse/${encodeURIComponent(req.params.section)}`,{page:req.query.page||1,per_page:req.query.per_page||40}));}catch(e){fail(res,e);}});
app.get('/api/catalog/search/suggest', async (req,res)=>{try{res.json(await apertureGet('/search/suggest',{q:String(req.query.q||'')}));}catch(e){fail(res,e);}});
app.get('/api/catalog/search', async (req,res)=>{try{const q=String(req.query.q||'').trim();if(!q)return res.status(400).json({error:'missing ?q='});res.json(await apertureSearch(q));}catch(e){fail(res,e);}});
app.get('/api/catalog/detail/:slug', async (req,res)=>{try{res.json(await apertureDetail(req.params.slug,req.query.subject_id||''));}catch(e){fail(res,e);}});
app.get('/api/catalog/episodes/:slug', async (req,res)=>{try{res.json(await apertureEpisodes(req.params.slug));}catch(e){fail(res,e);}});
app.get('/api/catalog/stream', async (req,res)=>{try{res.json(await apertureStream({subject_id:req.query.subject_id,slug:req.query.slug,season:req.query.se,episode:req.query.ep}));}catch(e){fail(res,e);}});
app.get('/api/catalog/qualities',async(req,res)=>{try{const qualities=await apertureQualities({subject_id:req.query.subject_id,slug:req.query.slug,season:req.query.se,episode:req.query.ep});res.json({status:'success',qualities});}catch(e){fail(res,e);}});
app.get('/api/catalog/diagnostics',async(req,res)=>{try{const params={subject_id:req.query.subject_id,slug:req.query.slug,season:req.query.se,episode:req.query.ep};const [detail,stream]=await Promise.all([apertureDetail(params.slug,params.subject_id),apertureStream(params)]);res.json({status:'success',provider:'Movie Box Aperture',title:detail.title,subject_id:detail.subject_id,slug:detail.slug,media_type:detail.media_type,overview_available:!!detail.overview,season_count:(detail.seasons||[]).length,has_resource:!!stream.has_resource,source_count:(stream.sources||[]).length,qualities:[...new Set((stream.sources||[]).map(x=>x.quality).filter(Boolean))],hls_count:Array.isArray(stream.hls)?stream.hls.length:0,dash_count:Array.isArray(stream.dash)?stream.dash.length:0});}catch(e){fail(res,e);}});
// Stream a provider-resolved source through TOYIN's own domain so the
// provider's required Referer can be supplied server-side. The caller never
// supplies a media URL, so this is not an open proxy or arbitrary redirect.
const pipeApertureSource = async (req,res,asDownload=false) => {
  const quality=String(req.query.quality||'best');
  if(!/^(best|360p|480p|720p|1080p|2160p)$/i.test(quality))return res.status(400).send('Invalid quality.');
  const d=await apertureStream({subject_id:req.query.subject_id,slug:req.query.slug,season:req.query.se,episode:req.query.ep});
  const rank=q=>{const v=String(q||'').toLowerCase();if(v==='4k'||v==='uhd')return 2160;const n=Number.parseInt(v)||0;return n>=1&&n<=8?n*360:n;};
  const candidates=d.sources.filter(x=>x && typeof x.url==='string' && /^https:\/\//i.test(x.url));
  const mp4=candidates.filter(x=>/mp4/i.test(String(x.format||''))||/\.mp4(?:$|\?)/i.test(x.url));
  const pool=asDownload?mp4:(mp4.length?mp4:candidates);
  const wanted=quality==='best'?null:rank(quality);
  const chosen=quality==='best'?pool.sort((a,b)=>rank(b.quality)-rank(a.quality))[0]:pool.find(x=>rank(x.quality)===wanted) || (asDownload?null:pool.find(x=>rank(x.quality)>=wanted));
  const proxyStream=async()=>{const numericQuality=rank(quality);const proxyQuality=[480,720,1080].includes(numericQuality)?String(numericQuality):'best';const params={detail_path:String(req.query.slug),quality:proxyQuality,se:Number(req.query.se)||0,ep:Number(req.query.ep)||0};const result=await axios.get(`${APERTURE_BASE}/api/stream/${encodeURIComponent(String(req.query.subject_id))}/proxy`,{params,responseType:'stream',timeout:0,validateStatus:status=>status===200||status===206,headers:{'User-Agent':'Mozilla/5.0 (compatible; TOYIN-CENEMA/1.0)',...(req.headers.range?{Range:req.headers.range}:{})}});const type=String(result.headers?.['content-type']||'').toLowerCase();if(/application\/(json|problem\+json)|text\/html/.test(type)){result.data?.destroy?.();throw new Error('Aperture proxy returned a non-video response.');}return result;};
  const requestHeaders={'User-Agent':'Mozilla/5.0 (compatible; TOYIN-CENEMA/1.0)','Referer':d.referer||APERTURE_BASE,...(req.headers.range?{Range:req.headers.range}:{})};
  let upstream;
  if(!chosen || (!asDownload && !(/mp4/i.test(String(chosen.format||'')) || /\.mp4(?:$|\?)/i.test(chosen.url)))){try{upstream=await proxyStream();}catch(proxyError){console.warn('[Aperture proxy fallback]',proxyError.message);return res.status(404).send(asDownload?'DOWNLOAD UNAVAILABLE':'WATCH UNAVAILABLE');}}
  else {try {upstream=await axios.get(chosen.url,{responseType:'stream',timeout:0,validateStatus:status=>status===200||status===206,headers:requestHeaders});const contentType=String(upstream.headers?.['content-type']||'').toLowerCase();if(/application\/(json|problem\+json)|text\/html/.test(contentType)){upstream.data?.destroy?.();upstream=await proxyStream();}} catch(directError) {upstream=await proxyStream();}}
  res.status(upstream.status);
  for(const h of ['content-type','content-length','content-range','accept-ranges'])if(upstream.headers[h])res.setHeader(h,upstream.headers[h]);
  res.setHeader('Cache-Control','no-store');
  if(asDownload){const title=String(req.query.filename||'toyin-cenema-video').replace(/\.mp4$/i,'').replace(/[^a-zA-Z0-9._-]+/g,'_').replace(/^[_ .-]+|[_ .-]+$/g,'').slice(0,120)||'toyin-cenema-video';res.setHeader('Content-Disposition',`attachment; filename="${title}.mp4"; filename*=UTF-8''${encodeURIComponent(title)}.mp4`);}
  upstream.data.on('error',()=>{if(!res.headersSent)res.status(502);res.end();});
  res.on('close',()=>{if(!res.writableEnded)upstream.data.destroy();});
  upstream.data.pipe(res);
};
app.get('/api/catalog/play',async(req,res)=>{try{await pipeApertureSource(req,res,false);}catch(e){console.warn('[play proxy]',e.message);if(!res.headersSent)res.status(502).send('WATCH UNAVAILABLE');else res.end();}});
app.get('/download',async(req,res)=>{try{await pipeApertureSource(req,res,true);}catch(e){console.warn('[download]',e.message);if(!res.headersSent)res.status(502).send('DOWNLOAD UNAVAILABLE');else res.end();}});

app.get('/api/config',(_req,res)=>res.json({ownerUrl:process.env.OWNER_USERNAME?`https://t.me/${String(process.env.OWNER_USERNAME).replace(/^@/,'')}`:null}));
app.get('/health',(_req,res)=>res.json({status:'ok',service:'TOYIN CENEMA'}));
app.get('/api/health',(_req,res)=>res.json({status:'ok'}));
app.get('/api',(_req,res)=>res.json({api:'TOYIN CENEMA API',version:'5.0.2-aperture-stream-sync',provider:'Movie Box Aperture',endpoints:['/api/catalog/home','/api/catalog/trending','/api/catalog/popular-movies','/api/catalog/latest','/api/catalog/movies','/api/catalog/series','/api/catalog/search?q=title','/api/catalog/detail/:slug','/api/catalog/episodes/:slug','/api/catalog/stream','/api/catalog/play','/download']}));
module.exports={app,apertureGet,apertureHome,apertureFeed,aperturePopularMovies,apertureSearch,apertureDetail,apertureEpisodes,apertureStream,apertureProbeQualities,apertureQualities,apertureItem};
