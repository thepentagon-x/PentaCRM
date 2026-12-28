# 1. Dependency versions

Checked against npm on 2026-12-28. Exact versions are saved and locked.

- **TypeScript 6.0, not 7.** `typescript-eslint` 8.77 accepts versions below 6.1 only.
- **Prisma 7.10.1 for the CLI, client and adapter.** The CLI's latest is 8.0.1, but the client and adapter are still on 7.10.1, and the versions must match.
- **BullMQ 6, Fastify 5, Next.js 16, React 19, Zod 4** are current stable releases with compatible peer ranges.
- **Overrides** in `pnpm-workspace.yaml` lift four packages inside `exceljs` and `prisma` to versions without known problems. Remove
  each one when its parent asks for that version itself.

Revisit when `typescript-eslint` supports TypeScript 7 or Prisma 8 ships a stable client.
