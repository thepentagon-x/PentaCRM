# Showcase

The web app on its own, for showing the product without a server: no API, database, Redis or worker. It has the same
pages as the product. The requests they send are answered inside the visitor's browser from
`apps/web/showcase/data.json`, and every change is kept in that browser (`localStorage`). So numbers, boards and
timelines change with what the visitor does, and two visitors never see each other's changes.

## Switching

| | Command | Address |
| --- | --- | --- |
| Full product | `pnpm dev` | http://localhost:3100 |
| Showcase | `pnpm dev:showcase` | http://localhost:3200 |

One folder runs one of them at a time. To run both, keep a second folder (below). The only difference is `NEXT_PUBLIC_SHOWCASE=true`, which the showcase commands set in
`apps/web/showcase/next.mjs`. It is not in `.env` or `packages/config`, so that no server setting can turn it on. It is settled when the app is built, so the normal build has none of the showcase in it,
and a running product cannot be switched by accident. Never set it for a real installation: it has no login.

`pnpm build:showcase` followed by `pnpm start:showcase` runs it as Vercel does. The two kinds of build share
`apps/web/.next`, so build again after switching. A second folder avoids that: `git worktree add ../pentacrm-showcase <branch>`.

## Putting it on Vercel

1. In Vercel, import the GitHub repository.
2. Set **Root Directory** to `apps/web`, and leave "Include files outside the root directory" on.
3. Under **Environment Variables**, add `ENABLE_EXPERIMENTAL_COREPACK` = `1`, so that Vercel uses the project's pnpm version.
4. Under **Settings, General**, choose **Node.js version** 24.x, the version it was tested with.
5. Under **Settings, Git**, choose the branch to publish as the production branch.
6. Deploy. `apps/web/vercel.json` holds the build command. No other setting is needed, and no password or key belongs there.

Anyone with the address can open it. To limit that, use Vercel's Deployment Protection.

## What is real and what is not

Works by the product's rules: leads, deals, contacts, organizations, tasks, notes, comments, files, boards, filters,
search, saved views, duplicates, converting, automations, dashboard, reports, CSV import and export, settings, teams,
roles, look and colors.

Simplified:

- The visitor is always Priya Nair, one of the sample people, as an admin. There is no login and no view as another role.
- Nothing leaves the browser. Emails, messages and calls are only listed as sent, and integrations stay marked as demo.
  Keys of real accounts are refused and not kept.
- Lead forms can be designed and published, but the code for a website receives no answers, as there is no server.
- An automation stops at a "wait" step, as nothing runs in the background. Scheduled automations and reports do not run.
- Export gives CSV, also when Excel is chosen. Import takes CSV up to 2,000 rows. Files can be up to 500 KB, as browsers
  keep about 5 MB for a site.
- Changes are removed after 7 days, with "Start over", and when new sample data is published. The dates of the sample data
  move along, so it always looks recent.

## Keeping it up to date

The requests are answered by `apps/web/showcase/server.ts`, a second version of the API's behavior. When a route or rule of
the API changes, change it there as well; a page that asks for something missing says it is not part of the showcase.
`server.test.ts` checks every list against the shapes in `packages/contracts`.

To make new sample data from the demo seed (needs `pnpm infra:up` and `.env`):

```sh
pnpm exec tsx apps/api/tests/showcase-data.ts
```
