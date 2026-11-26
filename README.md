# maia-fe

Part 4 of MAIA (the EU chatbot; plan: `EU_TPD_dashboard/docs/chatbot_plan.md`): the frontend. Its own folder (decided 26 Nov 2026),
next to `maia-db` (the database), `maia-ingest` (loading) and `maia-be` (the backend). It is served by the EU dashboard: the
dashboard's build copies it into its site, so MAIA stays one site, one login (Auth0, roles eu-user / eu-admin) and one deploy
(Cloud Run `eu-dashboard`).

## panel/ (built 26 Nov 2026)

The chat page ("Ask" tab) with its Admin view, ported from KAI's current panel: questions with streaming answers, the sources
table, the member chip offered (not applied silently), "Understood as" with ✕ (admins), "Missed something?" reports, the answer
check's notes, history per login in the browser. EU changes: filters Political group (`ep_group`), Member state, National party
(`party`), Member, Platform (adds LinkedIn and TikTok), Stance, Tobacco side + Strong only, "Only member states searched for
tobacco ties" (`tobacco_searched`); "Search in" adds Their posts (`posts`); sources show own posts (with the post link), country
background and checked notes; the member id is the MEP id (`p.mep`), and "Open member" finds the MEP in the page by it.

| File | What |
| --- | --- |
| `panel/panel.css` | the styles (KAI's, with the EU dashboard's type: 1.5px larger up to 15px) |
| `panel/panel.html` | the page section (`#pgChat`): sidebar, conversation, input |
| `panel/panel.js` | the panel and the Admin view |

**How it gets into the dashboard:** `EU_TPD_dashboard/2_dashboard/build_map.py` puts the three files where
`template/tail.html` has `<!--__MAIA_PANEL__-->` (from `../maia/maia-fe`, or `MAIA_FE=<folder>`). Without them the page is
built without the chat. The dashboard gives the panel `window.DASH_ME` (who is logged in, `/api/me`) and asks `window.MAIA`
which page `#admin` is. The tab only appears when `/api/health` answers, so a copy opened from disk never shows it.

**Try it locally** (no question is sent until you ask one; each costs OpenAI calls):

```
cd maia-be && MAIA_DATABASE_URL=postgresql://postgres:maia-local@localhost:5433/maia \
  SERVE_SITE="../../EU_TPD_dashboard/hosting/site" ../.venv/bin/uvicorn app.main:app --port 8000
```

then open http://localhost:8000/#chat.

## nginx/ (built 26 Nov 2026)

The route from the site to maia-be, inside the dashboard's nginx: `nginx/maia-api.conf.template` (`/api/*` except `/api/me` ->
`MAIA_BE_URL`, only after the login check, no buffering for the streamed answers, no `X-Auth-*` headers: maia-be reads who is
asking from the login cookie itself) and `nginx/06-maia.envsh` (fills in the address at start-up; without `MAIA_BE_URL` it removes
the route, so `/api/` answers 404 and the chat tab stays hidden). `build_map.py` copies both into `EU_TPD_dashboard/hosting/nginx/maia/`;
the dashboard's `site.conf.template` includes them and its `deploy_cloudrun.sh` takes `MAIA_BE_URL` (and adds the private network).
Tested locally in Podman (26 Nov): no cookie 401, a user's cookie reaches maia-be, a forged `X-Auth-Roles: eu-admin` 403, the
stream comes through unbuffered, and without `MAIA_BE_URL` the page still serves with no chat.

## Still to build

| What | Where |
| --- | --- |
| the admin pages for data: Add data (upload a delivery, check the plan, run), Runs (`ingest_runs`), Keys (each admin's own ICA key) | `admin/` |

maia-be's request format (the filters it takes) is in `maia-be/app/main.py` (`Filters`, `ChatIn`): `party`, `ep_group`,
`member_state`, `platform`, `sentiment`, `tobacco_side`, `strength`, `tobacco_searched`, dates, members; sources `tobacco`,
`comment_cards`, `comments`, `facts`, `posts`.
