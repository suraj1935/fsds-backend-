# Deploying the admin panel

Settings are listed by name only. Put the values in `.env` on the server (never in the repository, never in chat).

## Always needed in production
`ALLOWED_ORIGINS`, `LEAD_TO`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`.
`ADMIN_KEY` is optional; if set in production it must be at least 24 characters or the server refuses to start. Leave it empty to switch the key sign-in off.

## Google sign-in (optional, off by default)
Turn it on with `ADMIN_GOOGLE_ENABLED=true` and set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ADMIN_PUBLIC_URL` and `INITIAL_OWNER_EMAIL`. Optional: `ADMIN_DB_PATH` (default `data/admin/admin.sqlite`).

In production the server refuses to start, with a plain message that prints no value, if Google sign-in is on and any of the four settings is missing, or if `ADMIN_PUBLIC_URL` does not start with `https://`.

`ADMIN_PUBLIC_URL` is the public base address of the site, for example the address people type to open the admin panel, with no path. The redirect address sent to Google is built from it and never from the request.

### Google Cloud setup
1. Open the Google Cloud console and create a project (or pick one).
2. APIs and Services, OAuth consent screen: choose Internal if everyone has a company Google Workspace account, otherwise External. Fill in the app name and support email. Scopes needed: openid, email, profile.
3. APIs and Services, Credentials, Create credentials, OAuth client ID, type Web application.
4. Under Authorized redirect URIs add `<ADMIN_PUBLIC_URL>/auth/google/callback` exactly (https, no trailing slash).
5. Copy the client ID into `GOOGLE_CLIENT_ID` and the client secret into `GOOGLE_CLIENT_SECRET` in `.env` on the server.
6. Set `INITIAL_OWNER_EMAIL` to the Google account of the first owner. That person signs in once and becomes owner (only while no owner exists).
7. Restart the server. The start-up line shows `google sign-in: on`.
8. Sign in, open Settings, add people by email, or add a company domain (needs a Google Workspace account, because the sign-in must carry a hosted-domain claim). Personal Gmail addresses can only be added one by one.

### Notes
- Run behind HTTPS and set `TRUST_PROXY` to match your proxy so cookies are marked Secure correctly.
- Back up `data/admin/admin.sqlite` with the talent database. It holds users, allowed domains, hashed sessions and the activity log; no tokens or secrets.
- The emergency key (`ADMIN_KEY` as a Bearer token) still works and counts as owner. Its use is audited.
- Talent for signed-in users needs only `TALENT_ADMIN_ENABLED=true`. `TALENT_ADMIN_USE_LEADS_KEY` stays for local development only.
- Integrations (LinkedIn, Naukri, Indeed) are placeholders. Connecting each needs approval from that company.
