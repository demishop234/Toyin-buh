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
app.get('/api', (_req, res) => res.json({ api: 'TOYIN CENEMA API', version: '4.1.0', endpoints: ['/api/trending','/api/search?q=title','/api/availability/:type/:id','/api/movie/:id','/api/tv/:id','/api/mini/embed','/api/tv/:id/season/:season'] }));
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
module.exports={app,tmdb,shape,saTrending,saSearch,tmdbTrending};
