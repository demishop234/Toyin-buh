require('dotenv').config();
const express = require('express');
const axios = require('axios');
const crypto = require('crypto');
const path = require('path');
const app = express();
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  // Defensive headers for the Mini App shell; preserve supported embedded playback.
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));
const PLAYBACK_EMBED_BASE = (process.env.PLAYBACK_EMBED_BASE_URL || 'https://bingeapi.st').replace(/\/$/, '');
const PLAYBACK_MESSAGE_ORIGIN = (() => { try { return new URL(PLAYBACK_EMBED_BASE).origin; } catch { return ''; } })();

const TMDB = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p/';
const KEY = process.env.TMDB_API_KEY;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const SA_KEY = process.env.STREAMING_AVAILABILITY_API_KEY;
const SA_BASE = process.env.STREAMING_AVAILABILITY_BASE_URL || 'https://api.movieofthenight.com/v4';
const SA_COUNTRY = (process.env.STREAMING_AVAILABILITY_COUNTRY || 'NG').toUpperCase();
const sa = async (route, params = {}) => {
  if (!SA_KEY) throw new Error('STREAMING_AVAILABILITY_API_KEY is not configured. Add your Streaming Availability API key to the server environment.');
  const { data } = await axios.get(`${SA_BASE}${route}`, { params, headers: { 'X-API-Key': SA_KEY }, timeout: 20000 });
  return data;
};
const saItems = d => Array.isArray(d) ? d : (d?.shows || d?.results || d?.items || d?.data || []);
const saShape = show => {
  const ref = String(show.tmdbId || '').match(/^(movie|tv)\/(\d+)$/);
  const id = ref ? ref[2] : String(show.imdbId || show.id);
  const media_type = ref ? ref[1] : (show.showType === 'series' ? 'tv' : 'movie');
  const image = show.imageSet || {};
  const pick = o => typeof o === 'string' ? o : (o?.w720 || o?.w600 || o?.w480 || o?.w360 || o?.w240 || o?.url || null);
  return { id, title: show.title || show.originalTitle || 'Untitled', overview: show.overview || '', poster: pick(image.verticalPoster || image.poster || image.vertical), backdrop: pick(image.horizontalBackdrop || image.backdrop || image.horizontal), rating: show.rating == null ? null : Number(show.rating)/10, votes: 0, release_date: show.releaseYear ? `${show.releaseYear}-01-01` : show.firstAirYear ? `${show.firstAirYear}-01-01` : null, media_type, popularity: show.popularity || 0, imdb_id: show.imdbId || null, sa_id: show.id, showType: show.showType, streamingOptions: show.streamingOptions || {} };
};
const saShow = async (id, type='tv') => { const v=String(id), typed=/^tt\d+$/.test(v)||/^(movie|tv)\/\d+$/.test(v)?v:`${type}/${v}`; return sa(`/shows/${typed}`, {country:SA_COUNTRY,series_granularity:'episode'}); };
// Convert Streaming Availability records into canonical TMDB IDs before exposing
// them to the bot or website. The provider may return IMDb IDs (tt...), which
// must never be passed directly to /movie/:id or /tv/:id.
const normalizeSaItems = async records => {
  const resolved = await Promise.all(records.slice(0, 40).map(async raw => {
    try {
      const typed = String(raw.tmdbId || '').match(/^(movie|tv)\/(\d+)$/);
      let type = typed ? typed[1] : (raw.showType === 'series' ? 'tv' : 'movie');
      let tmdbId = typed ? typed[2] : '';
      const imdb = String(raw.imdbId || (/^tt\d+$/.test(String(raw.id || '')) ? raw.id : ''));
      if (!tmdbId && imdb) {
        const found = await tmdb(`/find/${encodeURIComponent(imdb)}`, { external_source: 'imdb_id' });
        const hit = (type === 'tv' ? found.tv_results : found.movie_results)?.[0]
          || found.movie_results?.[0] || found.tv_results?.[0];
        if (hit) { tmdbId = String(hit.id); type = hit.media_type || (found.tv_results?.[0] === hit ? 'tv' : type); }
      }
      // Some provider records expose a numeric TMDB ID in id when tmdbId is absent.
      if (!tmdbId && /^\d+$/.test(String(raw.id || ''))) tmdbId = String(raw.id);
      if (!tmdbId) return null;
      const image = raw.imageSet || {};
      const pick = o => typeof o === 'string' ? o : (o?.w720 || o?.w600 || o?.w480 || o?.w360 || o?.w240 || o?.url || null);
      return { ...shape({ id:Number(tmdbId), title:raw.title || raw.originalTitle, name:raw.title || raw.originalTitle,
        overview:raw.overview, poster_path:null, vote_average:raw.rating == null ? null : Number(raw.rating)/10,
        release_date:raw.releaseYear ? `${raw.releaseYear}-01-01` : null,
        first_air_date:raw.firstAirYear ? `${raw.firstAirYear}-01-01` : null, media_type:type }),
        poster:pick(image.verticalPoster || image.poster || image.vertical),
        backdrop:pick(image.horizontalBackdrop || image.backdrop || image.horizontal),
        media_type:type, imdb_id:imdb || null, streamingOptions:raw.streamingOptions || {} };
    } catch (e) { console.warn('[catalogue ID resolve]', raw?.title || raw?.id, e.message); return null; }
  }));
  return resolved.filter(Boolean);
};
const saTrending = async () => { const d=await sa('/shows/search/filters',{country:SA_COUNTRY,order_by:'popularity_1week',order_direction:'desc',series_granularity:'show',output_language:'en'}); return normalizeSaItems(saItems(d)); };
const tmdbTrending = async () => { const d=await tmdb('/trending/all/week',{language:'en-US'}); return (d.results||[]).filter(x=>['movie','tv'].includes(x.media_type)).map(x=>shape(x)); };
const saSearch = async q => { const d=await sa('/shows/search/title',{title:q,country:SA_COUNTRY,series_granularity:'show',output_language:'en'}); return normalizeSaItems(saItems(d)); };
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


// Movie Box Aperture integration. Catalogue identifiers are Aperture subject_ids,
// not TMDB IDs; slugs are retained for detail and stream resolution.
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
  const d = await apertureGet(`/detail/${encodeURIComponent(slug)}/episodes`);
  const raw = d?.seasons || d?.episodes_by_season || d?.data?.seasons || [];
  if (Array.isArray(raw) && raw.length) return { status:'success', seasons:raw.map((x,i)=>({season_number:Number(x.season_number ?? x.seasonNumber ?? x.se ?? x.number ?? i),name:x.name||x.title||`Season ${i}`,episodes:(x.episodes||[]).map((e,j)=>({episode_number:Number(e.episode_number??e.episodeNumber??e.ep??j+1),name:e.name||e.title||`Episode ${j+1}`,overview:e.description||e.overview||'',air_date:e.air_date||e.release_date||null}))})) };
  const eps = d?.episodes || d?.items || d?.results || d?.data || [];
  return { status:'success', seasons:[], episodes:Array.isArray(eps)?eps:[] };
};
const apertureStream = async ({subject_id, slug, season=0, episode=0}) => {
  if (!/^\d{5,30}$/.test(String(subject_id||''))) throw new Error('Invalid Aperture subject ID.');
  if (!/^[a-zA-Z0-9_-]{1,180}$/.test(String(slug||''))) throw new Error('Invalid Aperture title slug.');
  const d = await apertureGet(`/api/stream/${encodeURIComponent(subject_id)}`, { detail_path:slug, se:Number(season)||0, ep:Number(episode)||0 });
  const sources = [...(d.sources||[]), ...(d.hls||[]), ...(d.dash||[])].filter(x=>x && typeof x.url==='string' && /^https:\/\//i.test(x.url));
  return { ...d, sources };
};
app.get('/api/catalog/home', async (_req,res)=>{try{res.json(await apertureHome());}catch(e){fail(res,e);}});
app.get('/api/catalog/trending', async (req,res)=>{try{res.json(await apertureFeed('/trending',{page:req.query.page||1,per_page:req.query.per_page||40}));}catch(e){fail(res,e);}});
app.get('/api/catalog/latest', async (req,res)=>{try{res.json(await apertureFeed('/new-releases',{page:req.query.page||1,per_page:req.query.per_page||40}));}catch(e){fail(res,e);}});
app.get('/api/catalog/movies', async (req,res)=>{try{res.json(await apertureFeed('/movies',{page:req.query.page||1,per_page:req.query.per_page||40,sort:req.query.sort||'HOT'}));}catch(e){fail(res,e);}});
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
  if(asDownload){const title=String(req.query.filename||'toyin-cenema-video').replace(/[^a-zA-Z0-9._-]+/g,'_').slice(0,100);res.setHeader('Content-Disposition',`attachment; filename="${title}.mp4"`);}
  upstream.data.on('error',()=>{if(!res.headersSent)res.status(502);res.end();});
  res.on('close',()=>{if(!res.writableEnded)upstream.data.destroy();});
  upstream.data.pipe(res);
};
app.get('/api/catalog/play',async(req,res)=>{try{await pipeApertureSource(req,res,false);}catch(e){console.warn('[play proxy]',e.message);if(!res.headersSent)res.status(502).send('WATCH UNAVAILABLE');else res.end();}});
app.get('/download',async(req,res)=>{try{await pipeApertureSource(req,res,true);}catch(e){console.warn('[download]',e.message);if(!res.headersSent)res.status(502).send('DOWNLOAD UNAVAILABLE');else res.end();}});

app.get('/api/mini/embed', async (req, res) => {
  try {
    const type = req.query.type === 'tv' ? 'tv' : 'movie';
    const id = String(req.query.id || '');
    if (!/^(\d+|tt\d+)$/.test(id)) return res.status(400).json({ error: 'Invalid TMDB or IMDb ID' });
    let route;
    if (type === 'tv') {
      const season = Number(req.query.season), episode = Number(req.query.episode);
      if (!Number.isInteger(season) || season < 1 || !Number.isInteger(episode) || episode < 1) return res.status(400).json({ error: 'A valid season and episode are required.' });
      route = `/embed/tv/${encodeURIComponent(id)}/${season}/${episode}`;
    } else route = `/embed/movie/${encodeURIComponent(id)}`;
    const downloadMode = String(req.query.mode || 'watch') === 'download';
    const opts = new URLSearchParams({ color: 'e5092f', theme: 'dark', autoplay: '1', resume: '1', right_click: '0', download: downloadMode ? '1' : '0', title: '0' });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ status: 'success', type, id, embedUrl: `${PLAYBACK_EMBED_BASE}${route}?${opts.toString()}` });
  } catch (e) { res.status(500).json({ error: e.message || 'Could not prepare the streaming player.' }); }
});

// Open the same provider embed for the exact title/episode with its documented
// in-player download control enabled. This is not a direct-file URL: the provider
// owns its download flow and quality selector.
app.get('/api/mini/download', (req, res) => {
  const type = req.query.type === 'tv' ? 'tv' : 'movie';
  const id = String(req.query.id || '');
  if (!/^(\d+|tt\d+)$/.test(id)) return res.status(400).json({ available: false, error: 'Invalid movie or series ID.' });
  let route;
  if (type === 'tv') {
    const season = Number(req.query.season), episode = Number(req.query.episode);
    if (!Number.isInteger(season) || season < 1 || !Number.isInteger(episode) || episode < 1)
      return res.status(400).json({ available: false, error: 'A valid season and episode are required.' });
    route = `/embed/tv/${encodeURIComponent(id)}/${season}/${episode}`;
  } else route = `/embed/movie/${encodeURIComponent(id)}`;
  const opts = new URLSearchParams({ color: 'e5092f', theme: 'dark', autoplay: '1', resume: '1', right_click: '0', download: '1', title: '0' });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ available: true, mode: 'provider_download', directFile: false,
    message: 'The provider player is opening with its download control enabled. Choose a file in the provider player to begin downloading.',
    embedUrl: `${PLAYBACK_EMBED_BASE}${route}?${opts.toString()}` });
});
app.get('/api/tv/:id/season/:season', async (req,res) => {
  try {
    const sn=Number(req.params.season); if(!Number.isInteger(sn)||sn<0)return res.status(400).json({error:'Invalid season.'});
    let d, season; try { d=await saShow(req.params.id,'tv'); season=(d.seasons||[]).find(x=>Number(x.seasonNumber??x.season_number??x.number)===sn); } catch(providerError) { season=null; }
    let eps=season?.episodes||[];
    if(!eps.length) { const meta=await tmdb(`/tv/${encodeURIComponent(req.params.id)}/season/${sn}`); eps=(meta.episodes||[]).map(e=>({id:e.id,episodeNumber:e.episode_number,title:e.name,overview:e.overview,releaseDate:e.air_date})); }
    res.json({status:'success',season_number:sn,streamingOptions:season?.streamingOptions||{},episodes:eps.map((e,i)=>({id:e.id||`${req.params.id}-${sn}-${i+1}`,episode_number:e.episodeNumber||e.episode_number||i+1,name:e.title||e.name||`Episode ${i+1}`,overview:e.overview||'',air_date:e.releaseDate||e.airDate||e.air_date||null,streamingOptions:e.streamingOptions||{}}))});
  } catch(e){fail(res,e);}
});

app.get('/api/config', (_req,res) => res.json({ ownerUrl: process.env.OWNER_USERNAME ? `https://t.me/${String(process.env.OWNER_USERNAME).replace(/^@/,'')}` : null, playbackOrigin: PLAYBACK_MESSAGE_ORIGIN }));
app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'TOYIN CENEMA' }));
app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
app.get('/api', (_req, res) => res.json({ api: 'TOYIN CENEMA API', version: '4.2.0-aperture', provider: 'Movie Box Aperture', endpoints: ['/api/catalog/home','/api/catalog/trending','/api/catalog/latest','/api/catalog/movies','/api/catalog/series','/api/catalog/anime','/api/catalog/dramas/kdrama','/api/catalog/dramas/cdrama','/api/catalog/short-tv','/api/catalog/music','/api/catalog/documentaries','/api/catalog/sports','/api/catalog/coming-soon','/api/catalog/discover','/api/catalog/genres','/api/catalog/search?q=title','/api/catalog/detail/:slug','/api/catalog/episodes/:slug','/api/catalog/stream','/api/catalog/play','/download'] }));
app.get('/api/availability/:type/:id', async (req,res) => { try { const d=await saShow(req.params.id,req.params.type==='movie'?'movie':'tv'); res.json({status:'success',show:d,streamingOptions:d.streamingOptions||{},seasons:d.seasons||[]}); } catch(e){fail(res,e);} });
app.get('/api/latest', async (req,res) => { try { const d=await tmdb('/movie/now_playing',{page:req.query.page||1,region:req.query.region||'NG'}); res.json({status:'success',page:d.page,total_pages:d.total_pages,results:d.results.map(shape)}); } catch(e){fail(res,e);} });
app.get('/api/all', async (req,res) => { try { const d=await tmdb('/discover/movie',{page:req.query.page||1,sort_by:'popularity.desc'}); res.json({status:'success',page:d.page,total_pages:d.total_pages,results:d.results.map(shape)}); } catch(e){fail(res,e);} });
app.get('/api/trending', async (req,res) => {
  try { const results=await saTrending(); res.json({status:'success',window:'popularity',results}); }
  catch(e) { try { const d=await tmdb('/trending/all/week',{page:req.query.page||1}); res.json({status:'success',window:'week',results:(d.results||[]).filter(x=>['movie','tv'].includes(x.media_type)).map(shape),fallback:true}); } catch(fallbackError) { fail(res,fallbackError); } }
});
app.get('/api/home', async (req,res) => {
  try {
    const [trend, movies, tv, now, top] = await Promise.all([
      tmdb('/trending/all/week',{page:1}), tmdb('/movie/popular',{page:1,region:SA_COUNTRY}),
      tmdb('/tv/popular',{page:1}), tmdb('/movie/now_playing',{page:1,region:SA_COUNTRY}),
      tmdb('/movie/top_rated',{page:1,region:SA_COUNTRY})
    ]);
    const map=(items,type)=> (items||[]).map(x=>shape({...x,media_type:type}));
    res.json({status:'success',sections:[
      {id:'trending',title:'Trending this week',results:(trend.results||[]).filter(x=>['movie','tv'].includes(x.media_type)).map(shape)},
      {id:'movies',title:'Popular movies',results:map(movies.results,'movie')},
      {id:'series',title:'Popular series',results:map(tv.results,'tv')},
      {id:'now',title:'Now playing',results:map(now.results,'movie')},
      {id:'top',title:'Top rated movies',results:map(top.results,'movie')}
    ]});
  } catch(e) { fail(res,e); }
});
app.get('/api/movies', async (req,res) => { try { const d=await tmdb('/discover/movie',{page:req.query.page||1,sort_by:req.query.sort_by||'popularity.desc',with_original_language:req.query.language}); res.json({status:'success',page:d.page,total_pages:d.total_pages,results:(d.results||[]).map(x=>shape({...x,media_type:'movie'}))}); } catch(e){fail(res,e);} });
app.get('/api/series', async (req,res) => { try { const d=await tmdb('/tv/popular',{page:req.query.page||1}); res.json({status:'success',page:d.page,total_pages:d.total_pages,results:(d.results||[]).map(x=>shape({...x,media_type:'tv'}))}); } catch(e){fail(res,e);} });
app.get('/api/search', async (req,res) => { try { const q=String(req.query.q||'').trim(); if(!q)return res.status(400).json({error:'missing ?q='}); let results; try { results=await saSearch(q); } catch(providerError) { const d=await tmdb('/search/multi',{query:q,include_adult:false,page:1}); results=(d.results||[]).filter(x=>['movie','tv'].includes(x.media_type)).map(shape); } res.json({status:'success',query:q,total_results:results.length,results}); } catch(e){fail(res,e);} });
app.get('/api/movie/:id', async (req,res) => { try { const d=await tmdb(`/movie/${encodeURIComponent(req.params.id)}`,{append_to_response:'videos,credits,external_ids,similar'}); res.json({status:'success',...shape(d),runtime:d.runtime,genres:d.genres,imdb_id:d.external_ids?.imdb_id||null,cast:(d.credits?.cast||[]).slice(0,10).map(c=>({name:c.name,character:c.character,photo:c.profile_path?IMG+'w185'+c.profile_path:null})),trailer:d.videos?.results?.find(v=>v.site==='YouTube'&&v.type==='Trailer')?.key||null,similar:(d.similar?.results||[]).slice(0,10).map(shape)}); } catch(e){fail(res,e);} });
app.get('/api/tv/:id', async (req,res) => { try {
  const meta=await tmdb(`/tv/${encodeURIComponent(req.params.id)}`,{append_to_response:'videos,credits,external_ids'});
  let d; try { d=await saShow(req.params.id,'tv'); } catch(providerError) { d={...meta,id:`tv/${meta.id}`,title:meta.name,overview:meta.overview,showType:'series',firstAirYear:meta.first_air_date?.slice(0,4),imageSet:{verticalPoster:meta.poster_path?IMG+'w500'+meta.poster_path:null,horizontalBackdrop:meta.backdrop_path?IMG+'original'+meta.backdrop_path:null},rating:meta.vote_average*10,seasons:(meta.seasons||[]).map(s=>({...s,seasonNumber:s.season_number,episodes:[]})),streamingOptions:{}}; }
  const m=saShape(d); const trailer=meta.videos?.results?.find(x=>x.site==='YouTube'&&x.type==='Trailer');
  res.json({status:'success',...m,title:meta.name||m.title,overview:meta.overview||m.overview,poster:meta.poster_path?IMG+'w500'+meta.poster_path:m.poster,backdrop:meta.backdrop_path?IMG+'original'+meta.backdrop_path:m.backdrop,release_date:meta.first_air_date||m.release_date,rating:meta.vote_average??m.rating,trailer:trailer?.key||null,seasons:(d.seasons||[]).map(s=>({season_number:s.seasonNumber??s.season_number??s.number,name:s.title||s.name||`Season ${s.seasonNumber??s.season_number??s.number}`,episode_count:(s.episodes||[]).length,episodes:s.episodes||[]})),number_of_seasons:(d.seasons||[]).length,streamingOptions:d.streamingOptions||{}});
} catch(e){fail(res,e);} });
app.get('/api/watch/:id', async (req,res) => { const t=process.env.LICENSED_WATCH_URL_TEMPLATE; if(!t)return res.json({status:'unavailable',id:req.params.id,message:'No licensed streaming provider is configured.'}); res.json({status:'success',id:req.params.id,provider:'configured licensed provider',url:t.replaceAll('{tmdb_id}',encodeURIComponent(req.params.id)),type:'provider'}); });
const port=Number(process.env.PORT||3000);
if(require.main===module) app.listen(port,()=>console.log(`TOYIN CENEMA API listening on ${port}`));
module.exports={app,tmdb,shape,saTrending,saSearch,tmdbTrending,apertureHome,apertureFeed,apertureSearch,apertureDetail,apertureEpisodes,apertureStream,apertureItem};
