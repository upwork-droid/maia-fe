# maia-fe

Part 4 of MAIA (the EU chatbot; plan: `EU_TPD_dashboard/docs/chatbot_plan.md`): the frontend. Its own folder (decided 26 Nov 2026),
next to `maia-db` (the database), `maia-ingest` (loading) and `maia-be` (the backend). It is served by the EU dashboard: the
dashboard's build copies it into its site, so MAIA stays one site, one login (Auth0, roles eu-user / eu-admin) and one deploy
(Cloud Run `eu-dashboard`).

To build (the frontend step):

| What | Where it goes |
| --- | --- |
| the chat panel (KAI's panel, ported: questions, streaming answers, sources table, "Understood as", filters incl. LinkedIn and TikTok, "Search in" incl. Their posts) | `panel/` |
| the nginx route from the site to maia-be (`/api/chat/stream`, `/api/health`, `/api/merges/…`, `/api/feedback`), behind the login check | `nginx/` |
| the admin pages: Add data (upload a delivery, check the plan, run), Runs (the load runs, `ingest_runs`), Keys (each admin's own ICA key) | `admin/` |

maia-be's request format (the filters it takes) is in `maia-be/app/main.py` (`Filters`, `ChatIn`): `party`, `ep_group`,
`member_state`, `platform`, `sentiment`, `tobacco_side`, `strength`, `tobacco_searched`, dates, members; sources `tobacco`,
`comment_cards`, `comments`, `facts`, `posts`.
