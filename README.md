# TOYIN CENEMA

Telegram bot and web Mini App powered exclusively by Movie Box Aperture.

## Environment
- `BOT_TOKEN` — Telegram bot token
- `OWNER_ID` — owner Telegram ID
- `APERTURE_API_BASE_URL` — defaults to `https://movie-box-aperture-production.up.railway.app`
- `MINI_APP_URL` — your deployed TOYIN CENEMA URL
- `BOT_TOKEN_ENCRYPTION_KEY` — long random secret for user-created bots
- `DATABASE_PATH` — optional persistent JSON database path

No third-party catalogue key is required. Popular Movies is taken from the Aperture `/home` Popular Movie section for both the web app and Telegram bots (with `/movies/popular` as a fallback). TV seasons and episodes use Aperture detail/episodes; playback and downloads resolve through Aperture `/api/stream/{subject_id}`; if a signed CDN source rejects a direct request, TOYIN retries through Aperture’s range-aware `/api/stream/{subject_id}/proxy` endpoint. Downloads are named from the selected title and include season/episode identifiers for TV.
