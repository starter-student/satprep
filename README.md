# SATPrep Full Platform

A deploy-ready SAT practice website with guest practice, student accounts, persistent progress, an admin dashboard, and a Node.js REST API. The current learning library includes 100 interactive flashcards and the Digital SAT mock exam.

## Run locally

Requires Node.js 20+.

```bash
npm start
```

Open `http://localhost:3000` for the student site and `http://localhost:3000/admin.html` for the admin dashboard.

## Student features

- Guest practice without an account.
- Email/password student sign-up and login.
- Signed-in flashcard mastery progress synced to the server.
- Student progress summary and saved mock/practice attempt records.
- The existing mock exam and 100-card interactive deck.

## REST API

| Method | Endpoint | Purpose |
|---|---|---|
| GET | `/api/health` | Health check |
| GET | `/api/flashcards` | Public flashcard library |
| POST | `/api/auth/signup` | Create student account |
| POST | `/api/auth/login` | Sign in |
| GET | `/api/auth/me` | Current student |
| POST | `/api/auth/logout` | Revoke session |
| GET | `/api/account/progress` | Signed-in learner progress |
| POST | `/api/account/reviews` | Save signed-in flashcard review |
| POST | `/api/account/attempts` | Save a practice/mock attempt score |
| GET | `/api/admin/overview` | Admin platform metrics |
| POST | `/api/flashcards` | Add flashcard (admin key) |
| PATCH | `/api/flashcards/:id` | Edit flashcard (admin key) |
| DELETE | `/api/flashcards/:id` | Delete flashcard (admin key) |

Student endpoints use `Authorization: Bearer <token>`. Admin endpoints use `x-admin-key: <ADMIN_API_KEY>`. Set a strong `ADMIN_API_KEY` environment variable. Do not place it in public client-side code; enter it only in the admin page when connecting.

## Deploy to Render

1. Connect the Render integration in ChatGPT if you want deployment actions carried out here, or sign in at Render directly.
2. Push this folder to a private GitHub repository.
3. In Render, create a Blueprint from that repository and select `render.yaml`.
4. Render creates the Node web service and mounts its persistent disk at `/opt/render/project/src/data`.
5. Confirm `ADMIN_API_KEY` is generated in the service environment, deploy, then test `/api/health` and `/admin.html`.

The included Blueprint uses a paid Starter web service and 1 GB persistent disk. Review Render's current pricing before provisioning. No public deployment has been created yet.

## Production security and scaling notes

- Passwords are salted and hashed with Node's built-in scrypt; raw passwords are never stored.
- Session tokens are random bearer tokens; only their SHA-256 hashes are stored server-side. Sessions expire after 30 days.
- This first deployable version persists JSON files on a Render disk. It is appropriate for an initial low-traffic launch, not high-concurrency production. For a larger public platform, migrate users, sessions, reviews, attempts, and content to Render PostgreSQL, add email verification/password reset, login rate limiting, audit logs, and automated backups before broad launch.
- The admin dashboard is protected by the server-side admin key. Restrict access to trusted administrators and rotate the key if exposed.
- SAT score estimates and practice content are unofficial and are not affiliated with the College Board.
