# TOYIN CENEMA integration notes

This project uses TMDB for movie and TV catalogue metadata and the Zentra web API routes discovered in the supplied Zenthra site backup for streaming and downloads. The backup exposed frontend references to `/api/zen/status`, `/api/zen/play`, `/api/zen/download-info`, `/api/zen/download/check`, `/api/zen/download/subtitle`, and `/api/zen/media/renew`. The server-side implementation in this project uses the play, download-info, download-check, and media-renew routes.

The archive was a frontend backup, not the private Zentra backend. It did not include a provider-issued Zentra API key or server implementation. `ZENTRA_API_KEY` is therefore optional and must be filled with a credential issued by Zentra if their service requires one. The Supabase publishable key found in the backup is not a Zentra API key and is not reused as one.

The Mini App asks the API for available qualities when a movie or episode is selected. It does not set a default quality. Download links are proxied through short-lived encrypted tokens, and Download All Qualities returns a ZIP of available files. Live chat messages are stored in the configured persistent data directory. Telegram Mini App requests are validated against the bot token.

Static syntax checks do not prove the live Zentra endpoints are reachable or that the upstream account is authorized. Verify playback and download behavior after deployment with your own Zentra credentials and a title that the service supports.
