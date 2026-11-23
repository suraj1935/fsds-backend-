# FSDS website with the Genie chatbot

One Node server sends the website (`site/index.html`) and runs the chatbot (`/widget/chatbot.js`, `/api/lead`, `/api/ask`). No second address, no CORS setup for the page itself.

## Run
```
cp .env.example .env     # fill LEAD_TO, SMTP_*, and ALLOWED_ORIGINS (your site address, e.g. https://www.fsdss.com)
npm ci
npm start                # http://localhost:3005
```
For local testing set `NODE_ENV=development` and `ALLOWED_ORIGINS=http://localhost:3005`.

## Where things are
- `site/index.html`: the landing page. The chatbot is one script tag at the bottom.
- `public/`: the chatbot widget and its validator.
- `server/`, `config.js`: the chatbot server.
- `data/`: chatbot wording, Resources menu, open roles, and `knowledge/` for "Ask a question".
- `Dockerfile`: mount a persistent volume on `/app/leads`.

## Notes
- `/privacy` is linked from the chatbot and the footer, but no privacy page exists yet. Add one.
- `.env`, saved leads, `.bak` files, the demo page and tests from the v3.0 zip were left out on purpose.
- The server policy now allows inline scripts and styles, Google Fonts, https images and the Google Maps frame, because the page needs them.

## Owner's lead dashboard

Set `ADMIN_KEY` in `.env` to a long random value, restart, then open `/leads` and enter the key.
It lists job seekers (chatbot "Jobs" and the careers page form at `/careers`) and business requirements (chatbot "Projects" and "Resources"),
with status, notes, resume download and CSV export. Leave `ADMIN_KEY` empty to switch it off.
