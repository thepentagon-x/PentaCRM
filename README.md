# PentaCRM

An independent CRM for sales teams: leads, deals, contacts, email, lead capture, automations and
Google Ads conversion tracking. Built with Next.js, Fastify, PostgreSQL and Redis.

> Under construction. [TASKS.md](TASKS.md) lists what works today.

## Prerequisites

- Node.js 24.11 or later
- pnpm 12 (`npm i -g pnpm`)
- Docker with Compose v2

## Set up

```sh
pnpm install
cp .env.example .env
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"   # paste into ENCRYPTION_KEY in .env
pnpm infra:up       # PostgreSQL and Redis
pnpm db:generate
pnpm db:migrate
pnpm dev
```

| Service | Address |
| --- | --- |
| Web | http://localhost:3100 |
| API | http://127.0.0.1:4100 |
| Worker health | http://127.0.0.1:4101 |
| PostgreSQL | 127.0.0.1:5442 |
| Redis | 127.0.0.1:6390 |

## Commands

| Command | Does |
| --- | --- |
| `pnpm dev` | Runs web, API and worker with reload |
| `pnpm --filter @pentacrm/api dev` | Runs one service (`web`, `api` or `worker`) |
| `pnpm lint` / `pnpm typecheck` / `pnpm test` / `pnpm build` | Checks |
| `pnpm infra:down` | Stops PostgreSQL and Redis, keeping their data |
| `pnpm --filter @pentacrm/database migrate:dev --name <name>` | Creates a migration |

## Documentation

[Architecture](ARCHITECTURE.md) · [Tasks](TASKS.md) · [Contributor rules](CLAUDE.md) · [Database](docs/DATABASE.md) ·
[Frappe reference](docs/FRAPPE_REFERENCE.md) · [Decisions](docs/decisions)

## Troubleshooting

- **"Invalid environment"**: a variable in `.env` is missing or malformed. The message names it.
- **Port already in use**: change the port in `docker-compose.yml` and the matching URL in `.env`.
- **`src/generated` not found**: run `pnpm db:generate`.
