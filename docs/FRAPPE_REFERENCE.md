# Frappe CRM reference

Frappe CRM was studied for functional inspiration only. PentaCRM contains none of its code,
assets or branding, and has no runtime dependency on it. Inspected 2026-12-28.

## Local installation

| Item                   | Finding                                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Location               | `C:\MilanSony\CodingFiles\PentagonX\FrappeCRM` (`crm/` checkout, `dev/` Compose files)                               |
| Compose project        | `crm-dev`, file `dev/docker-compose.yml`                                                                             |
| CRM version            | `2.0.0-dev`, `develop` branch, commit `740da683a`                                                                    |
| Frappe framework       | `17.0.0-dev`                                                                                                         |
| Containers             | `crm-dev-frappe-1` (`frappe/bench:latest`), `crm-dev-mariadb-1` (`mariadb:11.8`), `crm-dev-redis-1` (`redis:alpine`) |
| Host ports             | 8000 (web), 9000 (socket.io), 8081 (Vite, only when started by hand)                                                 |
| Processes in the bench | web, socketio, worker, schedule                                                                                      |

The containers were stopped when inspection began. They were started with
`docker compose -p crm-dev start`, which does not recreate them, and were left running.
No configuration, volume or business record was changed. Signing in created a session, and
opening a lead may have marked it as viewed for the Administrator user.

## Verified in the running application

- Navigation: Home, Dashboard, Inbox, Leads, Deals, Contacts, Organizations, Notes, Tasks, Calendar, Call Logs, Chats.
- Leads list: quick filters, filter button, row selection, page sizes, status and assignee columns.
- Lead page: tabs for Activity, Emails, Details, Calls, Tasks, Notes, Attachments and Events; a side panel; "Convert to deal"; and a timeline mixing assignments, notes, comments, field changes, emails and calls.
- Deals Kanban: columns by status, cards with value, contact, owner and activity counts.
- Dashboard: number cards with change against the prior period, sales trend, funnel, deals by stage, source, territory and salesperson, and lost reasons. Date and salesperson filters.
- Default lead statuses: New, Contacted, Nurture, Qualified, Converted, Unqualified, Junk.
- Default deal statuses: Qualification 10%, Demo/Making 25%, Proposal/Quotation 50%, Negotiation 70%, Ready to Close 90%, Won 100%, Lost 0%.

## Read from the source checkout

Entity fields and role lists for leads, deals, organizations, tasks, call logs, views, SLAs, statuses and
the status change log. Roles are System Manager, Sales Manager and Sales User. Telephony covers Twilio and Exotel.

## Understood from documentation only

- Web forms with a drag-and-drop builder, required and hidden fields, and a public route.
- Data import, assignment rules (rotation or workload), service level agreements, sales hierarchy.
- Automations: an event, filters, then steps with waits and conditions, run in the background.
- Task reminders one day and one hour before the due date.
- WhatsApp messaging and templates; Meta lead sync with field mapping and a failure log.

## Differences in PentaCRM

| Area          | Frappe CRM                                | PentaCRM                                                            |
| ------------- | ----------------------------------------- | ------------------------------------------------------------------- |
| Stack         | Python, Frappe, MariaDB, Vue              | TypeScript, Fastify, PostgreSQL, Next.js                            |
| Lead pipeline | Leads normally convert to deals to be won | Leads can be won or lost directly; a deal is optional               |
| Stage meaning | Status "type"                             | Explicit category plus configurable transitions and required fields |
| Attribution   | Source and UTM fields                     | GCLID, GBRAID, WBRAID, UTM, first and last touch, stored as history |
| Google Ads    | Not a core feature                        | Lead form webhook and Data Manager conversion uploads               |
| Integrations  | Built into the app                        | Separate connector packages behind an SDK and registry              |
| Custom logic  | Server and form scripts                   | Declarative automations only; no code execution                     |

Not planned for the first version: products and price lists, territories, SLAs, calendar and booking pages,
ERPNext sync. They are not in the project brief.

## Not verified

- Sending or receiving email, WhatsApp, telephony and Meta sync: no accounts are connected locally.
- Automations, assignment rules, SLAs, import and forms were read about, not exercised, because using them would write to the Frappe database.
- Behaviour as a Sales Manager or Sales User. Only the Administrator view was opened.
