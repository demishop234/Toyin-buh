# TOYIN CENEMA — Telegram bot + Watch/Download Mini App

Node.js 20 application for Railway. The Telegram bot and browser Mini App use Streaming Availability API for catalogue search, popularity ordering, streaming availability, quality, audio/subtitle metadata, seasons and episodes. embedded playback provider supplies embedded playback.

## Railway deployment
The companion `Dockerfile` can extract the source archive during the Railway image build. Railway provides an HTTPS domain and automatically provisions TLS; no manual Certbot or Nginx setup is needed. See `INSTALL-RAILWAY.txt`.

## Required Railway Variables
- `BOT_TOKEN`
- `STREAMING_AVAILABILITY_API_KEY`
- `TMDB_API_KEY` (used for detailed Telegram bot title/episode cards)
- `STREAMING_AVAILABILITY_COUNTRY=ZA` (optional; defaults to South Africa as a regional catalogue setting)
- `BOT_TOKEN_ENCRYPTION_KEY` (required if users will create bots)
- `OWNER_ID` (defaults in example to `8845465939`)
- ``OWNER_USERNAME` (Telegram username used by the Contact Owner link; enter without `@`)
- `MINI_APP_URL` (set to generated Railway HTTPS domain)
- `DATABASE_PATH=/data/toyin-cenema.json`

Optional: `FORCE_JOINS`, `START_IMAGE`. `FORCE_JOINS` accepts comma-separated public channel usernames (for example `@mychannel`) or private channel IDs with invite links (for example `-1001234567890|https://t.me/+invite`). The bot must be an administrator in every required channel. The owner can add, list, and remove/disable channels from `/admin`; channels supplied through the environment are shown as ENV entries and can be disabled from the owner menu until they are added again in the environment.

## Local run
`npm install && npm start`

The Express service listens on `PORT` (Railway injects this). `/health` is the health check and `/` serves the Mini App. Streaming Availability API credentials remain server-side. embedded playback provider playback uses its documented iframe integration.

## Notes
The browser Mini App and Telegram bots use the Streaming Availability API for trending/popularity and title search. The main bot still uses TMDB for some detailed Telegram title cards. The Mini App embeds embedded playback provider for playback. Use only services and content you are authorized to access.


## Streaming Availability + embedded playback provider
Set `STREAMING_AVAILABILITY_API_KEY` from your Movie of the Night developer account. Obtain it from the official developer dashboard; the API uses the `X-API-Key` header. `STREAMING_AVAILABILITY_COUNTRY` defaults to `ZA`; change it to another country supported by the API if needed. Trending/popular catalogue and title search use the Streaming Availability API; TV seasons and episodes and official provider links are also sourced from it. embedded playback provider is used only for embedded movie/episode playback. The published embedded-player interface documents iframe playback and an in-player download page, but does not document a direct MP4/HLS URL endpoint or a per-title quality-list endpoint. The app hides the provider's own download control so users are not sent to a third-party-branded download page. The custom Download control therefore reports that direct downloads are unavailable until the provider supplies a supported direct-file API.

## Owner controls and user-created bots
Set `OWNER_ID` and `BOT_TOKEN_ENCRYPTION_KEY` in the environment. The owner panel (`/admin`) controls the main bot's public/private mode, access list, bot-creation permissions, users, user-created bots, and force-join channels. Users granted creation permission can connect a bot token from BotFather. Each created bot has its own `/admin` menu for public/private mode, access management, and user listing. Keep the encryption key stable across deployments.


## TOYIN CENEMA web dashboard
The public web app now opens with a cinematic Home dashboard containing a featured title and separate rows for Trending, Popular Movies, Popular Series, Now Playing, and Top Rated Movies. The navigation also has dedicated Movies, Series, and Trending catalogues. These catalogue sections use TMDB metadata; `TMDB_API_KEY` is required for Home and catalogue pages. Trending has a TMDB fallback if the Streaming Availability API is unavailable.

TV series detail pages show seasons first. Selecting a season loads its episodes; Watch, Download, and trailer actions are only shown after selecting an episode. Movie detail pages show their playback actions directly. Telegram Mini App links containing `id`, `type`, `season`, and `episode` are handled on page load.

`OWNER_USERNAME` controls the Contact Owner link. Set it without the `@`. `STREAMING_AVAILABILITY_COUNTRY` defaults to `NG`. `PLAYBACK_EMBED_BASE_URL` is an optional server-side override for the embedded playback integration base URL; leave it empty to use the configured default.

The web interface uses TOYIN CENEMA branding. Embedded playback still depends on the configured third-party playback integration and its availability; the dashboard cannot guarantee uptime or content availability from that provider. The playback timer updates only when the embedded player sends supported time/duration events. The streaming player retains its own adaptive quality selector inside the player. The published integration does not expose those actual quality options to the parent app, so the app does not invent a separate quality list. The Download action opens the same selected movie or season/episode in the embedded player with the provider's in-player download control enabled. The provider's own UI handles the available file choices. Exact synchronization with a quality selected inside the cross-origin WATCH iframe is not exposed by the published integration.

## Owner bot-creation and registered-bot controls

Open `/admin` with the configured `OWNER_ID` to manage user-added Telegram bots:

- **ALLOW BOT CREATION: ON/OFF** is a global owner-controlled switch. It is independent of the main bot's PUBLIC/PRIVATE setting and independent of each registered user bot's PUBLIC/PRIVATE setting.
- When global creation is OFF, the owner and users individually approved with **ALLOW SPECIFIC USER** can still register bots. When ON, any user who can access the bot can register a bot.
- **BOT MANAGEMENT** lists every registered user-added bot. Open an entry to start, stop, change that bot's own PUBLIC/PRIVATE mode, manage its access list, or delete it.
- **FULL CLEAR — DELETE ALL BOTS** asks for confirmation, stops all registered user bots, and removes all their saved records and encrypted tokens from the app database.

The global `allowBotCreation` setting is stored in `DATABASE_PATH` and survives restarts. Keep `DATABASE_PATH` on persistent storage if bot registrations and settings must survive host/container replacement.
