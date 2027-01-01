# PentaCRM

An independent CRM for sales teams: leads, deals, contacts, email, lead capture, automations and
Google Ads conversion tracking. Built with Next.js, Fastify, PostgreSQL and Redis.

> Live Google, Meta, WhatsApp and Twilio accounts have not been tried yet: that needs your credentials.
> In demo mode, pretend versions stand in for them and are labelled Demo. [TASKS.md](TASKS.md) has the details.

## Features

- **Leads:** table and Kanban board, stages with rules, assignment, follow-ups, custom fields, saved views, bulk changes,
  duplicate review, import from CSV and Excel, export.
- **Deals, contacts, organizations, tasks, notes, comments, files** and one timeline for each record.
- **Lead capture:** forms for your website, a REST endpoint, and lead forms from Google Ads and Meta. The ad, campaign and
  click ID stay with the lead.
- **Google Ads conversions:** Qualified, Not Qualified and Closed Won are reported through Google's Data Manager API, once, with visible
  status and retries.
- **Email, WhatsApp and calls** beside the lead, through Gmail, WhatsApp Business and Twilio.
- **Automations**, reminders, a dashboard, reports and scheduled report notices.
- **AI assistant** (optional, Claude): ask questions, summaries, drafts for a person to send, sorted leads, and changes that
  wait for a confirmation.
- **User guide** at `/guide`, and one search (Ctrl K) for records, settings, actions and help.
- **Appearance:** light or dark, three colors and black and white, for each person.
- **Access:** admin, manager and sales roles, private notes and mailboxes, audit log.

## How it fits together

Three programs share one PostgreSQL database and Redis: `apps/web` (the interface), `apps/api` (REST) and `apps/worker`
(background jobs). Business rules are in `packages/domain`, use cases in `packages/application`, and each outside service in
its own package under `packages/connectors`. [ARCHITECTURE.md](ARCHITECTURE.md) explains the rest.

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
pnpm db:seed         # roles, stages and, with DEMO_MODE=true, sample records
pnpm dev
```

| Service       | Address               |
| ------------- | --------------------- |
| Web           | http://localhost:3100 |
| API           | http://127.0.0.1:4100 |
| Worker health | http://127.0.0.1:4101 |
| PostgreSQL    | 127.0.0.1:5442        |
| Redis         | 127.0.0.1:6390        |

### Demo accounts

With `DEMO_MODE=true` the seed adds six accounts. All use the password in `DEMO_PASSWORD`.

| Email                                               | Role            |
| --------------------------------------------------- | --------------- |
| admin@pentacrm.example.com                          | Admin           |
| manager@pentacrm.example.com                        | Manager         |
| priya@, tom@, lena@ and marcus@pentacrm.example.com | Sales Executive |

For a real workspace, set `DEMO_MODE=false` and run
`ADMIN_EMAIL=you@company.com ADMIN_PASSWORD='a long password' pnpm db:seed` once.

To run it for real, with HTTPS, several copies and backups, see [Deployment](docs/DEPLOYMENT.md).

## Commands

| Command                                                      | Does                                                                                                   |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `pnpm dev`                                                   | Runs web, API and worker with reload                                                                   |
| `pnpm --filter @pentacrm/api dev`                            | Runs one service (`web`, `api` or `worker`)                                                            |
| `pnpm lint` / `pnpm typecheck` / `pnpm test` / `pnpm build`  | Checks                                                                                                 |
| `pnpm build && pnpm test:e2e` | Browser tests on their own database. Stop `pnpm dev` first |
| `pnpm demo:reset`                                            | Replaces the records in the local demo with fresh ones. Keeps settings, and refuses any other database |
| `pnpm infra:down`                                            | Stops PostgreSQL and Redis, keeping their data                                                         |
| `pnpm --filter @pentacrm/database migrate:dev --name <name>` | Creates a migration                                                                                    |

## Documentation

[Architecture](ARCHITECTURE.md) · [Tasks](TASKS.md) · [Contributor rules](CLAUDE.md) · [API](docs/API.md) · [Lead capture](docs/LEAD_CAPTURE.md) · [Automations](docs/AUTOMATIONS.md) · [AI assistant](docs/AI.md) · [Connectors](docs/CONNECTORS.md) · [Deployment](docs/DEPLOYMENT.md) · [Security](docs/SECURITY.md) · [Database](docs/DATABASE.md) ·
[Frappe reference](docs/FRAPPE_REFERENCE.md) · [Decisions](docs/decisions)

## Troubleshooting

- **"Invalid environment"**: a variable in `.env` is missing or malformed. The message names it.
- **Port already in use**: change the port in `docker-compose.yml` and the matching URL in `.env`.
- **`src/generated` not found**: run `pnpm db:generate`.
