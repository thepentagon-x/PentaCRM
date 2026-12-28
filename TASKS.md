# Tasks

## Completed
- [x] Phase 0: environment and Frappe inspection
- [x] Phase 1: workspace, tooling, Docker services, CI, core documents
- [x] Database schema and first migration (brought forward from Phase 3)
- [x] Domain rules: permissions, stages, matching, attribution, Google formatting, conditions
- [x] Phase 2: interface foundation and all screens, on a read-only fixture API (removed in Phase 4)
- [x] Phase 3: seed data, guarded demo reset, a private database per test file
- [x] Phase 4: application services, authentication, REST API, OpenAPI, audit log and rate limits
- [x] Phase 5: dashboard, reports, boards, duplicates, conversion, tasks, views, reminders, import, export, inbox, worker
- [x] Phase 6: connector SDK and registry, OAuth, health checks, Gmail, Google Ads settings
- [x] Phase 7: lead forms, website script, Google lead webhook, conversion uploads
- [x] Phase 8: Meta lead ads, WhatsApp messages and templates, calls and recordings with Twilio
- [x] Phase 9: automation engine, scheduled reports, Google Ads funnel report, Excel export of reports
- [x] Phase 10: images, proxy with load balancing, caching, script policy, metrics and alerts, clean-up, tested backup and restore
- [x] Phase 11: clean install from the README, first start from the deployment guide, every check, dependency audit
- [x] Notion-like look, colors and dark mode for each person, search for settings and help, user guide, service logos
- [x] Nginx instead of Caddy as the proxy, with automatic certificates
- [x] New logo and tab icon, a start animation, a home page and a 404 page
- [x] Showcase: the web app alone with sample data in the browser, ready for Vercel (`docs/SHOWCASE.md`)

## In Progress
Nothing.

## Next
- [ ] Push to a remote and let CI run for the first time, including the job that starts the production stack
- [ ] Connect the real accounts below and try each once

## Backlog
- [ ] Sign the webhooks that automations send, so the receiver can check where they come from
- [ ] Download photos and files from WhatsApp messages
- [ ] Encrypt backups and copy them to another place by themselves
- [ ] More than 500 names in menus, and pages for older conversations

## Blocked
Built and tested against pretend services. Each needs an account:

| Integration | Needed |
| --- | --- |
| Gmail | A Google OAuth client, and Google's review unless the app is internal |
| Google Ads lead forms | A lead form in Google Ads with our webhook address and key |
| Google Ads conversions | The same OAuth client with the Data Manager API, the account and conversion action IDs |
| Meta lead ads, WhatsApp | A Meta business app and a system user's token |
| Calls | A Twilio account and number |

## Final commits
`git log --merges master` lists one merge for each phase. The last ones: Phase 9 `eaf96b8`, Phase 10 `96aa8fc`, Phase 11 is the
merge of `feature/final-verification`.
