# FS Utilities

A Discord moderation bot built with **TypeScript**, **Sapphire Framework**, **discord.js**, **Prisma + PostgreSQL** (infractions, error reports) and **SQLite** (command cooldowns). Prefix commands only (default prefix `>`).

## Features

- Moderation: `warn` (+ shortcuts), `mute`, `unmute`, `ban`, `unban`, `note`, `warnings`, `infractioninfo`, `rminfraction`, `reason`, `nick`, `moderate`, `slowmode`
- Automod: duplicates, links, mass emojis, walls of text, severe and filtered words, with escalation (warns -> mute -> ban)
- Every infraction is logged to a Discord channel
- Centralized error handling: unexpected errors get a UUID, are logged to console + `logs/`, stored in PostgreSQL and (optionally) posted to an error channel. Owners can run `>error <uuid>`
- Utility: `help`, `ping`, `stats`, `whois`, `membercount`, `avatar`, `rule`; fun: `bean`, `jigsaw`
- Staff are identified by role IDs, owners by user IDs (all in `.env`)

## Setup (short version)

1. Install Node.js 22 LTS, PostgreSQL (with pgAdmin) and optionally Docker Desktop.
2. Copy `.env.example` to `.env` and fill it in.
3. `npm install`
4. `npx prisma migrate deploy`
5. `npm run dev` (or `docker compose up -d --build`)

In the Discord Developer Portal enable the **Server Members** and **Message Content** privileged intents.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Compile and start the bot |
| `npm run build` / `npm start` | Compile / run compiled code |
| `npm run typecheck` | Type-check without emitting |
| `npm run prisma:deploy` | Apply database migrations |
| `npm run prisma:studio` | Browse the database in the browser |

## Project layout

```
prisma/            schema + migrations
src/index.ts       entry point
src/commands/      moderation, util, fun, config commands
src/listeners/     ready, messageCreate (automod), error handlers
src/preconditions/ StaffOnly, OwnerOnly, SqliteCooldown
src/lib/           env, logging, database, errors, moderation services, automod
src/config/        automod limits, word lists, rules text
```
