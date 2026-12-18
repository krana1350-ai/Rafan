# Rafan

Rafan is a Bengali-first personal assistant with private chat, saved memories, reminders, account safety checks, and a small web interface. It uses Node.js built-ins and the Anthropic Messages API; there are no runtime npm dependencies.

## Run locally

Use Node.js 22 or newer. Create a `.env` file or export these variables in your shell:

```sh
ANTHROPIC_API_KEY=your-anthropic-api-key
RAFAN_TOKENS=replace-with-a-long-random-token:your-user-id
ADMIN_TOKEN=replace-with-a-different-long-random-token
DATA_FILE=server/data/store.json
```

Generate tokens locally with `openssl rand -hex 32`. Never commit `.env`, API keys, user tokens, or the data file. `RAFAN_TOKENS` accepts comma-separated `token:user-id` pairs. Configure `HELPLINE_PHONE`, `HELPLINE_EMAIL`, and `HELPLINE_HOURS` if you want support details shown after a safety lock.

```sh
npm run check
npm start
```

Open `http://localhost:3000` and sign in with the token assigned to your user. The browser keeps the token only for the current tab session. The admin API uses `ADMIN_TOKEN`; it is not the regular user token.

## Deploy to Render

This repository includes a Render Blueprint in `render.yaml`. In Render, create a **Blueprint** from this repository and provide `ANTHROPIC_API_KEY` and `RAFAN_TOKENS` when prompted. Render generates `ADMIN_TOKEN`. Copy the generated admin token from the Render environment settings and store it securely; never put it in this repository.

The Blueprint uses a paid Starter web service with a 1 GB persistent disk mounted at `/var/data`, because user memories and reminders must survive deploys and restarts. `DATA_FILE` points to that disk. The service runs the built-in `/health` endpoint for health checks. Add the configured helpline environment variables in Render if desired.

After deployment, verify `/health`, sign in with a configured user token, and confirm a message can be sent. Do not treat the service as production-ready until the required secrets are set and the live checks succeed.

## Data and operations

- User data is stored in the `DATA_FILE` JSON file. Back up the persistent disk before maintenance; the app does not provide an automated backup service.
- A malformed existing data file stops startup instead of silently replacing it with an empty store.
- The admin unlock endpoint requires staff identity and verification details and is served only over the authenticated admin API.
- Run `npm run check` before publishing changes. CI runs the same syntax and test checks on Node.js 22.
