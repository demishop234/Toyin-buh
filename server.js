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
  // Defensive headers for the Mini App shell; do not apply a restrictive CSP that
  // could break the cross-origin BingeAPI iframe or Telegram WebApp bridge.
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));
const BINGEAPI_BASE = 'https://bingeapi.st';

const TMDB = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p/';
const KEY = process.env.TMDB_API_KEY;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const SA_KEY = process.env.STREAMING_AVAILABILITY_API_KEY;
const SA_BASE = process.env.STREAMING_AVAILABILITY_BASE_URL || 'https://api.movieofthenight.com/v4';
// Streaming Availability expects supported ISO country codes in lowercase.
const SA_COUNTRY = (process.env.STREAMING_AVAILABILITY_COUNTRY || 'za').trim().toLowerCase();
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
const saTrending = async () => { const d=await sa('/shows/search/filters',{country:SA_COUNTRY,order_by:'popularity_1week',order_direction:'desc',series_granularity:'show',output_language:'en'}); return saItems(d).map(saShape); };
const saSearch = async q => { const d=await sa('/shows/search/title',{title:q,country:SA_COUNTRY,series_granularity:'show',output_language:'en'}); return saItems(d).map(saShape); };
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
  const upstream = e.response?.data;
  const message = upstream?.message || upstream?.error || upstream?.status_message || e.message || 'Request failed';
  console.error('[API request failed]', status, message);
  res.status(status).json({ status: 'error', error: message });
}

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
    const opts = new URLSearchParams({ color: 'f4c542', theme: 'dark', autoplay: '1', resume: '1', right_click: '0' });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ status: 'success', type, id, embedUrl: `${BINGEAPI_BASE}${route}?${opts.toString()}` });
  } catch (e) { res.status(500).json({ error: e.message || 'Could not prepare the streaming player.' }); }
});

// BingeAPI's published integration is iframe-only. It does not expose a direct
// download URL, per-title quality list, file size, trending, or search endpoint.
app.get('/api/mini/download', (req, res) => res.json({ available: false, message: 'Direct downloads are not exposed by BingeAPI.' }));
app.get('/api/tv/:id/season/:season', async (req,res) => {
  try {
    const sn=Number(req.params.season);
    if(!Number.isInteger(sn)||sn<0)return res.status(400).json({error:'Invalid season.'});

    // Streaming Availability supplies provider links, but some catalogue records
    // omit episode objects. Use TMDB as the authoritative episode-list fallback.
    let saSeason=null;
    try {
      const availability=await saShow(req.params.id,'tv');
      saSeason=(availability.seasons||[]).find(x=>Number(x.seasonNumber??x.season_number??x.number)===sn)||null;
    } catch(_) {}

    let episodes=saSeason?.episodes||[];
    let source='streaming-availability';
    if(!episodes.length) {
      const tmdbSeason=await tmdb(`/tv/${encodeURIComponent(req.params.id)}/season/${sn}`);
      episodes=(tmdbSeason.episodes||[]).map(e=>({
        id:e.id, episodeNumber:e.episode_number, title:e.name,
        overview:e.overview, airDate:e.air_date
      }));
      source='tmdb-fallback';
    }
    res.json({status:'success',season_number:sn,episode_source:source,
      streamingOptions:saSeason?.streamingOptions||{},
      episodes:episodes.map((e,i)=>({
        id:e.id||`${req.params.id}-${sn}-${i+1}`,
        episode_number:Number(e.episodeNumber??e.episode_number??i+1),
        name:e.title||e.name||`Episode ${i+1}`,
        overview:e.overview||'',
        air_date:e.releaseDate||e.airDate||e.air_date||null,
        streamingOptions:e.streamingOptions||{}
      }))
    });
  } catch(e){fail(res,e);}
});

app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'TOYIN CENEMA' }));
app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
app.get('/api', (_req, res) => res.json({ api: 'TOYIN CENEMA API', version: '4.0.0', endpoints: ['/api/trending','/api/search?q=title','/api/availability/:type/:id','/api/movie/:id','/api/tv/:id','/api/mini/embed','/api/tv/:id/season/:season'] }));
app.get('/api/availability/:type/:id', async (req,res) => { try { const d=await saShow(req.params.id,req.params.type==='movie'?'movie':'tv'); res.json({status:'success',show:d,streamingOptions:d.streamingOptions||{},seasons:d.seasons||[]}); } catch(e){fail(res,e);} });
app.get('/api/latest', async (req,res) => { try { const d=await tmdb('/movie/now_playing',{page:req.query.page||1,region:req.query.region||'NG'}); res.json({status:'success',page:d.page,total_pages:d.total_pages,results:d.results.map(shape)}); } catch(e){fail(res,e);} });
app.get('/api/all', async (req,res) => { try { const d=await tmdb('/discover/movie',{page:req.query.page||1,sort_by:'popularity.desc'}); res.json({status:'success',page:d.page,total_pages:d.total_pages,results:d.results.map(shape)}); } catch(e){fail(res,e);} });
app.get('/api/trending', async (req,res) => { try { const results=await saTrending(); res.json({status:'success',window:'popularity',results}); } catch(e){fail(res,e);} });
app.get('/api/search', async (req,res) => { try { const q=String(req.query.q||'').trim(); if(!q)return res.status(400).json({error:'missing ?q='}); const results=await saSearch(q); res.json({status:'success',query:q,total_results:results.length,results}); } catch(e){fail(res,e);} });
app.get('/api/movie/:id', async (req,res) => { try { const d=await tmdb(`/movie/${encodeURIComponent(req.params.id)}`,{append_to_response:'videos,credits,external_ids,similar'}); res.json({status:'success',...shape(d),runtime:d.runtime,genres:d.genres,imdb_id:d.external_ids?.imdb_id||null,cast:(d.credits?.cast||[]).slice(0,10).map(c=>({name:c.name,character:c.character,photo:c.profile_path?IMG+'w185'+c.profile_path:null})),trailer:d.videos?.results?.find(v=>v.site==='YouTube'&&v.type==='Trailer')?.key||null,similar:(d.similar?.results||[]).slice(0,10).map(shape)}); } catch(e){fail(res,e);} });
app.get('/api/tv/:id', async (req,res) => {
  try {
    let availability=null;
    try { availability=await saShow(req.params.id,'tv'); } catch (_) {}
    // TMDB metadata is used to guarantee a season list even when the availability
    // provider returns a show without embedded season/episode records.
    const meta=await tmdb(`/tv/${encodeURIComponent(req.params.id)}`);
    const saSeasons=availability?.seasons||[];
    const seasons=(meta.seasons||[]).map(s=>{
      const n=Number(s.season_number);
      const fromSa=saSeasons.find(x=>Number(x.seasonNumber??x.season_number??x.number)===n);
      return {season_number:n,name:s.name||fromSa?.title||`Season ${n}`,
        episode_count:Number(s.episode_count??fromSa?.episodes?.length??0),
        episodes:fromSa?.episodes||[]};
    });
    const shaped=availability?saShape(availability):shape({...meta,media_type:'tv'});
    res.json({status:'success',...shaped,seasons,number_of_seasons:seasons.length,
      streamingOptions:availability?.streamingOptions||{}});
  } catch(e){fail(res,e);} 
});
app.get('/api/watch/:id', async (req,res) => { const t=process.env.LICENSED_WATCH_URL_TEMPLATE; if(!t)return res.json({status:'unavailable',id:req.params.id,message:'No licensed streaming provider is configured.'}); res.json({status:'success',id:req.params.id,provider:'configured licensed provider',url:t.replaceAll('{tmdb_id}',encodeURIComponent(req.params.id)),type:'provider'}); });
const port=Number(process.env.PORT||3000);
if(require.main===module) app.listen(port,()=>console.log(`TOYIN CENEMA API listening on ${port}`));
module.exports={app,tmdb,shape,saTrending,saSearch};
