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
- [x] New logo and tab icon, a start animation, a home page and a 404 page (company "g" logo since 2026-12-31)
- [x] Website forms API: one address that turns the submissions of any form into leads, and lists what arrived
- [x] CI runs on GitHub, including the job that starts the production stack
- [x] AI assistant: questions, summaries, drafts, lead labels, suggested details, daily plan, changes after a confirmation,
      automations in plain words, a monthly limit, and clear warnings when Claude does not work
- [x] Runs beside other sites on one server, and puts new versions of `master` online by itself after their checks
- [x] Each lead shows who last did something there, and when
- [x] One mailbox for the team: everyone sends from the company's address under their own name
- [x] Disconnecting a mailbox removes its emails from the CRM everywhere
- [x] Not Qualified stage, reported to Google Ads under its own conversion action with the value 0
- [x] Managers and admins are notified of a new lead that nobody has
- [x] Audit log: also logouts, notes, comments, calls, files, views and errors, with a filter; entries are removed after
      three months; old and new values only for fields that are not personal
- [x] User guide checked against every screen; a test fails when it names a button that no longer exists

## In Progress
Nothing.

## Next
- [ ] AI assistant: add an API key, then try the prompts on the demo data with the list in `docs/AI.md` and improve them
- [ ] Connect the real accounts below and try each once

## Easy integrations (planned)
Goal: people click **Connect** and sign in, instead of pasting IDs. Each service still needs our app registered once.

**Decided**
- [x] Who will use PentaCRM: only our company (2026-12-29). With Google Workspace it can use an "Internal" Google app,
      which needs no review.

**Step 1: Google and Twilio**
- [ ] Register one Google app, with the Gmail API and the Data Manager API turned on (done by a person in Google Cloud)
- [x] Read the Google client ID and secret from the server's settings, once for Gmail and Google Ads
- [x] Gmail: only a Connect button, no ID fields
- [x] Google Ads conversions: only the account and conversion IDs, then Connect
- [x] Google Ads lead forms: the CRM makes the key; copy it and the address into Google Ads
- [ ] Twilio: enter the account SID and token, choose the number from a list, and set its webhook address automatically
- [x] Google: tests, user guide and `docs/CONNECTORS.md`
- [ ] Twilio: tests, user guide and `docs/CONNECTORS.md`

**Step 2: Meta**
- [ ] Register one Meta app; verify the business and pass Meta's app review where they are required
- [ ] Facebook lead ads: sign in with Facebook and choose the page
- [ ] WhatsApp: sign in with Facebook and choose the number
- [ ] Tests, user guide and `docs/CONNECTORS.md`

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
| AI assistant | An Anthropic API key with credit |
| Calls | A Twilio account and number |

## Final commits
`git log --merges master` lists one merge for each phase. The last ones: Phase 9 `eaf96b8`, Phase 10 `96aa8fc`, Phase 11 is the
merge of `feature/final-verification`.
