# Architecture

A modular monolith deployed as three independent processes that share code but not memory.

```mermaid
flowchart LR
  Browser --> Proxy[Nginx: HTTPS, routing, balancing]
  Site[Customer website form] --> Proxy
  Providers[Google, Meta, WhatsApp, Twilio] -- webhooks --> Proxy
  Proxy -- everything else --> Web[web x n: Next.js]
  Proxy -- /api --> API[api x n: Fastify]
  API --> PG[(PostgreSQL)]
  API --> Redis[(Redis)]
  Worker[worker x n: BullMQ] --> PG
  Worker --> Redis
  Worker -- connectors --> Providers
```

## Packages

| Package | Owns | May import |
| --- | --- | --- |
| `domain` | Business rules as pure functions: stages, permissions, matching, hashing | nothing internal |
| `contracts` | Zod schemas for API input and output, shared by API and web | nothing internal |
| `auth` | Password hashing, tokens, encryption of secrets | nothing internal |
| `config` | Reading and validating environment variables | nothing internal |
| `database` | Prisma schema, migrations, client, seed | nothing internal |
| `connector-sdk` | The connector interface and registry | `domain` |
| `connectors/*` | One external provider each | `connector-sdk`, `domain` |
| `application` | Use cases. The only place that writes CRM data | `domain`, `contracts`, `database`, `auth`, `connector-sdk` |
| `demo-data` | Fictional people, leads and conversations | nothing internal |
| `ui` | Reusable interface components | nothing internal |
| `apps/api` | HTTP: authentication, validation, routing | everything except `ui` |
| `apps/worker` | Queues and schedules | everything except `ui` |
| `apps/web` | The interface | `contracts`, `domain`, `ui` |

ESLint enforces the import rules that matter most (`eslint.config.js`).

`infrastructure` holds images, proxy, monitoring and scripts. `tests/e2e` holds the browser tests.

## Domain modules

| Module in `domain` | Decides |
| --- | --- |
| `permissions` | What each role may do, and whose records a person sees |
| `stages` | Which moves are allowed, what they need, and when a milestone counts |
| `identity` | How emails and phone numbers are compared, and when two people are probably the same. It never merges |
| `attribution` | Which visit and click ID belong to a lead |
| `conversion` | What is reported to Google, how identifiers are written and hashed, and the transaction ID |
| `contact-events` | How message and call states may change |
| `ai-cost` | What a request to Claude costs, and when the monthly limit is near or reached |
| `time` | Days and report periods in the workspace's time zone |

Tables and their relationships are drawn in [docs/DATABASE.md](docs/DATABASE.md).

## API

REST under `/api/v1`. A route in `apps/api/src/routes` is one entry: address, Zod contracts, and the service to call. From
that entry come validation, the session check, the output check and the OpenAPI page. Details: [docs/API.md](docs/API.md).

## Interface

- `packages/ui/src/styles.css` holds every color, for light and dark. `apps/web/lib/theme.ts` turns a person's three colors into
  the same variables and makes sure text stays readable. The account stores the choice; a cookie repeats it for the first paint.
- `apps/web/lib/pages.ts` lists every screen once. The menu, page headings, settings list and search read it.
- `apps/web/features/guide/content.ts` is the user guide. Change it together with the screen it describes.
- Dark mode uses `light-dark()`: Chrome and Edge 123, Firefox 120, Safari 17.5 or later.

## Connectors

A connector is a package that talks to one outside service and returns plain data. It gets a session with decrypted access and
never sees the database. The registry is the only place that lists them, so adding one changes no CRM code. In demo mode
each runs a simulator, which the interface labels Demo. Details: [docs/CONNECTORS.md](docs/CONNECTORS.md).

## Technology

| Choice | Because |
| --- | --- |
| Fastify beside Next.js, not API routes inside it | API and web scale and fail on their own |
| PostgreSQL with Prisma | Relations, transactions and constraints carry the rules. Reports use SQL |
| BullMQ on Redis | Retries, delays, limits and schedules across several workers |
| Database sessions, not JWT | Turning off an account or changing a role works at once |
| Zod contracts shared by web and API | One definition for types, validation and documentation |
| Nginx | Widely known. Its official image requests certificates and finds copies by itself |

Security decisions are in [docs/SECURITY.md](docs/SECURITY.md).

## AI assistant

`packages/application/src/ai` asks Claude through Anthropic's library. Its tools call the services in this package as the signed-in
person, and changes wait for a confirmation. Details: [docs/AI.md](docs/AI.md).

## Rules that hold everywhere

- **One way in.** Every lead source calls the same application service to create a lead.
- **Permissions live in the application layer.** Each service call takes an `Actor`. Hiding a button is not authorization.
- **Events are reliable.** A change and its outbox event are saved in one transaction; the worker publishes them to queues.
- **Jobs can run twice.** Each has a database key that makes the second run do nothing.
- **Services are stateless.** Sessions, rate limits and queues live in PostgreSQL or Redis, so any service can run several copies.

## Routing and scaling

- The proxy sends `/api` to the API and everything else to the web app, to the copy with the fewest open requests. It finds
  copies through DNS and tries another one when a copy refuses. In development, Next.js passes `/api` on instead.
- Workers take no requests. They have their own network and can be scaled or stopped without touching web and API.
- Any copy can answer any request. Uploaded files are on a volume that API and workers share; `FileStore` is the one class
  to replace for object storage.
- On SIGTERM a service stops taking work, finishes what it has and closes its connections.

## Background work

1. A change and its `OutboxEvent` are committed together. Workers move events to queues with `SKIP LOCKED`, so several can do it.
2. The event ID is the job ID, so each queue takes an event once. Jobs try six times, waiting longer each time or as long as the
   service asked for. A refusal is not repeated.
3. Repeating work (reminders, syncs, schedules, clean-up) is a BullMQ scheduler, so one worker takes each turn.
4. The state of all work is in PostgreSQL. If Redis loses its data, timers pick up conversions and automation runs that are due,
   and every five minutes emails, imports and webhook events that no queue holds. A WhatsApp message in that position is marked as
   failed and its sender decides, because nothing can tell whether it left.

## Caching

Redis holds answers for a short time (`packages/application/src/cache.ts`). The database always decides.

| What | Kept under | For | Ends when |
| --- | --- | --- | --- |
| Menus: people, stages, sources, custom fields | everyone, because it is the same for all | 60 s | one of them is saved |
| Dashboard | the person and their permissions | 15 s | that person changes something |

- Each scope has a version in its keys. A change commits first and then raises the version. Whoever read the old rows stores them
  under the old version, which nobody asks for again.
- Checks, permissions, records and lists are always read from the database. A colleague's change can take 15 seconds to reach the
  totals on a dashboard, and nothing else.
- Without Redis, reads go to the database. Sign-in stops, because its attempt counter must not be skipped.

## When it grows

Not built, because nothing needs it yet: a read replica for reports and exports, PgBouncer when copies outgrow the connection
limit, object storage for files, and partitions for `Activity` and `AuditLog`. Each fits behind code that exists in one place.

## Decisions

- [Dependency versions](docs/decisions/0001-dependency-versions.md)
- [One workspace for each installation](docs/decisions/0002-one-workspace-per-installation.md)
- [Preventing duplicate conversions](docs/decisions/0003-conversion-idempotency.md)
- [The AI on our own server](docs/decisions/0005-ai-on-our-own-server.md)
