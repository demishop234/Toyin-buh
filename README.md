# TOYIN CENEMA — Telegram bot + Watch/Download Mini App

Node.js 20 application for Railway. The Telegram bot and browser Mini App use Streaming Availability API for catalogue search, popularity ordering, streaming availability, quality, audio/subtitle metadata, seasons and episodes. BingeAPI supplies embedded playback.

## Railway deployment
The companion `Dockerfile` can extract the source archive during the Railway image build. Railway provides an HTTPS domain and automatically provisions TLS; no manual Certbot or Nginx setup is needed. See `INSTALL-RAILWAY.txt`.

## Required Railway Variables
- `BOT_TOKEN`
- `STREAMING_AVAILABILITY_API_KEY`
- `TMDB_API_KEY` (used for detailed Telegram bot title/episode cards)
- `STREAMING_AVAILABILITY_COUNTRY=ZA` (optional; defaults to South Africa as a regional catalogue setting)
- `BOT_TOKEN_ENCRYPTION_KEY` (required if users will create bots)
- `OWNER_ID` (defaults in example to `8845465939`)
- `MINI_APP_URL` (set to generated Railway HTTPS domain)
- `DATABASE_PATH=/data/toyin-cenema.json`

Optional: `FORCE_JOIN_CHANNELS`, `START_IMAGE`.

## Local run
`npm install && npm start`

The Express service listens on `PORT` (Railway injects this). `/health` is the health check and `/` serves the Mini App. Streaming Availability API credentials remain server-side. BingeAPI playback uses its documented iframe integration.

## Notes
The browser Mini App and Telegram bots use the Streaming Availability API for trending/popularity and title search. The main bot still uses TMDB for some detailed Telegram title cards. The Mini App embeds BingeAPI for playback. Use only services and content you are authorized to access.


## Streaming Availability + BingeAPI
Set `STREAMING_AVAILABILITY_API_KEY` from your Movie of the Night developer account. Obtain it from the official developer dashboard; the API uses the `X-API-Key` header. `STREAMING_AVAILABILITY_COUNTRY` defaults to `ZA`; change it to another country supported by the API if needed. Trending/popular catalogue and title search use the Streaming Availability API; TV seasons and episodes and official provider links are also sourced from it. BingeAPI is used only for embedded movie/episode playback. The supplied BingeAPI documentation does not expose a direct MP4/HLS download endpoint, so the Download control explains this limitation and official provider links are shown when available.

## Owner controls and user-created bots
Set `OWNER_ID` and `BOT_TOKEN_ENCRYPTION_KEY` in the environment. The owner panel (`/admin`) controls the main bot's public/private mode, access list, bot-creation permissions, users, and user-created bots. Users granted creation permission can connect a bot token from BotFather. Each created bot has its own `/admin` menu for public/private mode, access management, and user listing. Keep the encryption key stable across deployments.


TV episode-list fallback: season and episode metadata is taken from TMDB when Streaming Availability does not return episode entries. Streaming Availability remains the source for country-specific provider links; BingeAPI still receives a specific TMDB season and episode for playback.
