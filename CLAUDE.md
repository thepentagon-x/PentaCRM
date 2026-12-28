# Rules for contributors and coding agents

Read this and [ARCHITECTURE.md](ARCHITECTURE.md) before changing code.

## Architecture
- Business rules go in `packages/domain` as pure functions. Use cases go in `packages/application`.
- Route handlers only authenticate, validate, call one service and return. No Prisma in `apps/api` routes.
- Every application service takes an `Actor` and checks permission before reading or writing.
- Connectors import only `connector-sdk` and `domain`. They never touch the database.
- Do not add an abstraction for a single use. Prefer the platform, then an installed dependency, then new code.

## TypeScript
- Strict mode, no `any`, no non-null assertions on external data. Validate at the boundary with Zod.
- Import types with `import type`. Throw `DomainError` for expected failures; its message reaches the user.

## Database
- Change `schema.prisma`, then run `pnpm --filter @pentacrm/database migrate:dev --name <name>`. Never edit an applied migration.
- Rules Prisma cannot express go in the migration SQL with a comment.
- A change to several tables is one transaction, with its activity, audit and outbox rows.

## Security
- Never log or return email bodies, tokens, passwords, or raw or hashed personal identifiers.
- Integration credentials are stored only through `SecretBox`.
- Never commit `.env`. Add new variables to `.env.example` and `packages/config`.

## Testing
- Domain rules need unit tests. Services and routes need integration tests against `pentacrm_test`.
- External providers are always mocked. Test the refusal as well as the success of each permission.

## Git
- Branch from `master` as `feature/<name>`. Conventional commits. Never push unless asked.
- Before merging: `pnpm lint && pnpm typecheck && pnpm test && pnpm build`.
- Update `TASKS.md`, and any document the change makes untrue, in the same branch.

## Do not touch
- The `crm-dev` Frappe containers and `../FrappeCRM`. They are a read-only reference.
