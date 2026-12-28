# Architecture

A modular monolith deployed as three independent processes that share code but not memory.

```mermaid
flowchart LR
  Browser --> Proxy[Reverse proxy]
  Site[Customer website form] --> Proxy
  Providers[Google, Meta, WhatsApp] -- webhooks --> Proxy
  Proxy --> Web[web: Next.js]
  Proxy --> API[api: Fastify]
  API --> PG[(PostgreSQL)]
  API --> Redis[(Redis)]
  Worker[worker: BullMQ] --> PG
  Worker --> Redis
  Worker -- connectors --> Providers
```

## Packages

| Package | Owns | May import |
| --- | --- | --- |
| `domain` | Business rules as pure functions: stages, permissions, matching, hashing, conditions | nothing internal |
| `contracts` | Zod schemas for API input and output, shared by API and web | nothing internal |
| `auth` | Password hashing, tokens, encryption of secrets | nothing internal |
| `config` | Reading and validating environment variables | nothing internal |
| `database` | Prisma schema, migrations, client, seed | nothing internal |
| `connector-sdk` | The connector interface and registry | `domain` |
| `connectors/*` | One external provider each | `connector-sdk`, `domain` |
| `application` | Use cases. The only place that writes CRM data | `domain`, `contracts`, `database`, `auth`, `connector-sdk` |
| `ui` | Reusable interface components | nothing internal |
| `apps/api` | HTTP: authentication, validation, routing | everything except `ui` |
| `apps/worker` | Queues and schedules | everything except `ui` |
| `apps/web` | The interface | `contracts`, `domain`, `ui` |

ESLint enforces the import rules that matter most (`eslint.config.js`).

## Rules that hold everywhere

- **One way in.** Every lead source calls the same application service to create a lead.
- **Permissions live in the application layer.** Each service call takes an `Actor`. Hiding a button is not authorization.
- **Events are reliable.** A change and its outbox event are saved in one transaction; the worker publishes them to queues.
- **Jobs can run twice.** Each has a database key that makes the second run do nothing.
- **Services are stateless.** Sessions, rate limits and queues live in PostgreSQL or Redis, so any service can run several copies.

## Decisions

Recorded in [docs/decisions](docs/decisions).
