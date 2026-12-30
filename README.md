# TOYIN CENEMA

TOYIN CENEMA is a Telegram bot with a Telegram Mini App for movie and TV discovery, Zentra-powered streaming quality selection, direct downloads, and live chat. The existing Telegram owner/admin controls remain in the bot; there is no separate web dashboard.

## Configuration

Copy `.env.example` to `.env` and fill in the values. Keep `BOT_TOKEN`, `TMDB_API_KEY`, `ZENTRA_API_KEY`, `BOT_TOKEN_ENCRYPTION_KEY`, and `STREAM_TOKEN_SECRET` private. `ZENTRA_API_BASE_URL` defaults to `https://zenthra.space`. The Zentra API key must be issued by the Zentra service if its endpoints require authentication; this project cannot mint a provider credential.

Set `MINI_APP_URL` to the public HTTPS URL where this app is deployed. The bot opens the app using Telegram Web App buttons. Keep `REQUIRE_TELEGRAM_WEBAPP_AUTH=true` in production.

## Streaming and downloads

The Mini App does not choose a default quality. When a title is opened, it queries Zentra's `/api/zen/play` and `/api/zen/download-info` routes and displays only the qualities returned by the service. Selecting a quality prepares playback and a direct attachment download where the service exposes a downloadable file. “Download All Qualities” packages all downloadable files into one ZIP. Zentra's `/api/zen/download/check` is used to verify individual downloads.

The app uses short-lived signed media URLs and keeps the Zentra key on the server. These measures reduce casual scraping but cannot prevent screen recording, browser inspection by an authorized viewer, or all forms of scraping.

## Live chat

Live chat messages are stored in `CHAT_DATABASE_PATH` (default `/data/live-chat.json`). On Railway, use a persistent volume mounted at `/data` if messages should survive redeploys.

## Run

Node.js 18 or newer is required. Run `npm install`, then `npm start`. `npm run check` performs JavaScript syntax checks.
