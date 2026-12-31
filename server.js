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
const apertureType = item => [2,10].includes(Number(item?.subject_type)) ? 'tv' : (item?.media_type === 'tv' ? 'tv' : 'movie');
const apertureItem = item => ({
  id: String(item?.subject_id ?? item?.id ?? ''), subject_id: String(item?.subject_id ?? item?.id ?? ''),
  slug: String(item?.slug ?? ''), title: item?.title || item?.name || 'Untitled',
  media_type: apertureType(item), subject_type: item?.subject_type ?? null,
  poster: item?.poster_url || item?.poster || null, backdrop: item?.backdrop_url || item?.backdrop || null,
  overview: item?.description || item?.overview || '', rating: item?.rating == null ? null : Number(item.rating),
  release_date: item?.release_date || (item?.year ? `${item.year}-01-01` : null), year: item?.year || '',
  genre: item?.genre || '', badge: item?.badge || '', is_nsfw: item?.is_nsfw === true
});
const apertureItems = data => {
  const candidate = Array.isArray(data) ? data : (data?.items || data?.results || data?.subjects || data?.list || data?.data?.items || data?.data?.results || data?.data || []);
  const raw = Array.isArray(candidate) ? candidate : (candidate?.items || candidate?.results || []);
  return raw.map(apertureItem).filter(x => x.id && x.slug && !x.is_nsfw);
};
const apertureHome = async () => {
  const d = await apertureGet('/home');
  return { status: 'success', sections: (d.sections || []).map((s,i) => ({ id: String(s.section || `section-${i}`).toLowerCase().replace(/[^a-z0-9]+/g,'-'), title: s.section || 'Discover', results: apertureItems(s) })) };
};
const apertureFeed = async (route, params = {}) => { const d = await apertureGet(route, params); return { status:'success', page:Number(d.page||1), total_pages:Number(d.total_pages||1), results:apertureItems(d) }; };
const apertureSearch = async q => { const d = await apertureGet('/search', { q, page:1, per_page:40 }); return { status:'success', query:q, results:apertureItems(d), total_results:Number(d.total||d.total_results||0) }; };
const apertureDetail = async slug => {
  if (!/^[a-zA-Z0-9_-]{1,180}$/.test(String(slug||''))) throw new Error('Invalid Aperture title slug.');
  const d = await apertureGet(`/detail/${encodeURIComponent(slug)}`);
  const raw = d?.subject || d?.detail || d?.data || d;
  const base = apertureItem(raw);
  const seasonsRaw = raw?.seasons || d?.seasons || [];
  return { status:'success', ...base, overview:raw?.description || raw?.overview || base.overview,
    seasons:seasonsRaw.map((x,i)=>({ season_number:Number(x.season_number ?? x.seasonNumber ?? x.se ?? x.number ?? i), name:x.name || x.title || `Season ${x.season_number ?? x.seasonNumber ?? x.number ?? i}`, episode_count:Number(x.episode_count ?? x.episodeCount ?? x.episodes?.length ?? 0), episodes:x.episodes || [] })).filter(x=>x.season_number>=0),
    raw };
};
const apertureEpisodes = async slug => {
  if (!/^[a-zA-Z0-9_-]{1,180}$/.test(String(slug||''))) throw new Error('Invalid Aperture title slug.');
  const [episodeResponse, detailResponse] = await Promise.all([
    apertureGet(`/detail/${encodeURIComponent(slug)}/episodes`),
    apertureGet(`/detail/${encodeURIComponent(slug)}`).catch(() => null)
  ]);
  const unwrap = value => value?.data?.data || value?.data || value?.result || value;
  const d = unwrap(episodeResponse) || {};
  const detailRoot = unwrap(detailResponse) || {};
  const detail = detailRoot.subject || detailRoot.detail || detailRoot;
  const rawSeasons = d.seasons || d.episodes_by_season || d.data?.seasons || detail.seasons || [];
  const normalizeEpisode = (e,j,seasonNo) => ({
    id:String(e.id ?? e.episode_id ?? `${seasonNo}-${j+1}`),
    episode_number:Number(e.episode_number ?? e.episodeNumber ?? e.ep ?? e.number ?? j+1),
    season_number:Number(e.season_number ?? e.seasonNumber ?? seasonNo),
    name:e.name || e.title || e.episode_name || `Episode ${j+1}`,
    overview:e.description || e.overview || '', air_date:e.air_date || e.release_date || e.airDate || null
  });
  let seasons = Array.isArray(rawSeasons) ? rawSeasons.map((x,i) => {
    const number=Number(x.season_number ?? x.seasonNumber ?? x.se ?? x.number ?? i);
    const eps=x.episodes || x.items || x.results || [];
    return {season_number:number,name:x.name||x.title||`Season ${number}`,episode_count:Number(x.episode_count ?? x.episodeCount ?? eps.length ?? 0),episodes:Array.isArray(eps)?eps.map((e,j)=>normalizeEpisode(e,j,number)):[]};
  }) : [];
  if (!seasons.length) {
    const flat=d.episodes || d.items || d.results || d.data?.episodes || (Array.isArray(d.data)?d.data:[]);
    if (Array.isArray(flat) && flat.length) {
      const grouped=new Map();
      for (const [i,e] of flat.entries()) { const n=Number(e.season_number ?? e.seasonNumber ?? e.se ?? 1); if(!grouped.has(n))grouped.set(n,[]); grouped.get(n).push(normalizeEpisode(e,i,n)); }
      seasons=[...grouped.entries()].map(([n,episodes])=>({season_number:n,name:`Season ${n}`,episode_count:episodes.length,episodes}));
    }
  }
  return {status:'success',seasons,episodes:seasons.flatMap(x=>x.episodes)};
};
const apertureStream = async ({subject_id, slug, season=0, episode=0}) => {
  if (!/^\d{5,30}$/.test(String(subject_id||''))) throw new Error('Invalid Aperture subject ID.');
  if (!/^[a-zA-Z0-9_-]{1,180}$/.test(String(slug||''))) throw new Error('Invalid Aperture title slug.');
  const d = await apertureGet(`/api/stream/${encodeURIComponent(subject_id)}`, { detail_path:slug, se:Number(season)||0, ep:Number(episode)||0 });
  const sources = [...(d.sources||[]), ...(d.hls||[]), ...(d.dash||[])].filter(x=>x && typeof x.url==='string' && /^https:\/\//i.test(x.url));
  return { ...d, sources };
};
const aperturePopularMovies = async () => {
  const home = await apertureHome();
  const section = home.sections.find(s => /popular\s*movie/i.test(s.title));
  if (section?.results?.length) return {status:'success',page:1,total_pages:1,results:section.results};
  return apertureFeed('/movies/popular',{page:1,per_page:40});
};
app.get('/api/catalog/home', async (_req,res)=>{try{res.json(await apertureHome());}catch(e){fail(res,e);}});
app.get('/api/catalog/trending', async (req,res)=>{try{res.json(await apertureFeed('/trending',{page:req.query.page||1,per_page:req.query.per_page||40}));}catch(e){fail(res,e);}});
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
app.get('/api/catalog/detail/:slug', async (req,res)=>{try{res.json(await apertureDetail(req.params.slug));}catch(e){fail(res,e);}});
app.get('/api/catalog/episodes/:slug', async (req,res)=>{try{res.json(await apertureEpisodes(req.params.slug));}catch(e){fail(res,e);}});
app.get('/api/catalog/stream', async (req,res)=>{try{res.json(await apertureStream({subject_id:req.query.subject_id,slug:req.query.slug,season:req.query.se,episode:req.query.ep}));}catch(e){fail(res,e);}});
// Stream a provider-resolved source through TOYIN's own domain so the
// provider's required Referer can be supplied server-side. The caller never
// supplies a media URL, so this is not an open proxy or arbitrary redirect.
const pipeApertureSource = async (req,res,asDownload=false) => {
  const quality=String(req.query.quality||'best');
  if(!/^(best|360p|480p|720p|1080p|2160p)$/i.test(quality))return res.status(400).send('Invalid quality.');
  const d=await apertureStream({subject_id:req.query.subject_id,slug:req.query.slug,season:req.query.se,episode:req.query.ep});
  const rank=q=>{const v=String(q||'').toLowerCase();if(v==='4k'||v==='uhd')return 2160;return Number.parseInt(v)||0;};
  const candidates=d.sources.filter(x=>x && typeof x.url==='string' && /^https:\/\//i.test(x.url));
  const mp4=candidates.filter(x=>/mp4/i.test(String(x.format||''))||/\.mp4(?:$|\?)/i.test(x.url));
  const pool=asDownload?mp4:candidates;
  const wanted=quality==='best'?null:rank(quality);
  const chosen=quality==='best'?pool.sort((a,b)=>rank(b.quality)-rank(a.quality))[0]:pool.find(x=>rank(x.quality)===wanted);
  if(!chosen)return res.status(404).send(asDownload?'DOWNLOAD UNAVAILABLE':'WATCH UNAVAILABLE');
  const upstream=await axios.get(chosen.url,{responseType:'stream',timeout:0,validateStatus:status=>status===200||status===206,headers:{'User-Agent':'Mozilla/5.0 (compatible; TOYIN-CENEMA/1.0)','Referer':d.referer||APERTURE_BASE,...(req.headers.range?{Range:req.headers.range}:{})}});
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
app.get('/api',(_req,res)=>res.json({api:'TOYIN CENEMA API',version:'5.0.0-aperture-only',provider:'Movie Box Aperture',endpoints:['/api/catalog/home','/api/catalog/trending','/api/catalog/popular-movies','/api/catalog/latest','/api/catalog/movies','/api/catalog/series','/api/catalog/search?q=title','/api/catalog/detail/:slug','/api/catalog/episodes/:slug','/api/catalog/stream','/api/catalog/play','/download']}));
module.exports={app,apertureGet,apertureHome,apertureFeed,aperturePopularMovies,apertureSearch,apertureDetail,apertureEpisodes,apertureStream,apertureItem};
