# Connectors

A connector is a package that talks to one outside service. It knows nothing about leads, users or the
database. The CRM hands it a session and gets plain data back.

```mermaid
flowchart LR
  Page[Integrations page] --> API --> Service[application: connections.ts]
  Service -- "session: settings + decrypted access" --> Connector
  Connector -- "normalized data or ProviderError" --> Service --> DB[(PostgreSQL)]
  Worker --> Service
  Connector --> Provider[Outside service]
```

## States

| State | Meaning |
| --- | --- |
| Not configured | No settings saved |
| Demo | Runs on the connector's built-in simulator. Nothing leaves the CRM. Only with `DEMO_MODE=true` |
| Connected | The last check or sync reached the service |
| Syncing | Reading new data now |
| Error | The last check or sync failed. The page shows why |
| Disconnected | Access was erased, or was never given |

The worker checks every connection hourly, so an error clears by itself once the service answers again.

## Connecting Gmail and Google Ads

One Google app serves both. Someone with access to the company's Google Cloud registers it once:

1. In Google Cloud, create a project in the company's organization. Turn on the **Gmail API** and, for conversions, the
   **Data Manager API**.
2. Under **Google Auth Platform**, set the audience to **Internal**. Only people in your Google Workspace can then sign
   in, and Google does not have to review the app.
3. Create an OAuth client of type *Web application*. Add the redirect address `<WEB_ORIGIN>/api/v1/connectors/oauth/callback`.
   On your own computer that is `http://localhost:3100/api/v1/connectors/oauth/callback`. One client can have several.
4. Put the client ID and secret in `.env` as `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (`.env.production` on a
   server), and start the API and the worker again.

After that, nobody needs IDs or secrets:

- **Gmail**: each person opens Settings, Integrations, Gmail and presses **Connect**.
- **Google Ads conversions**: an admin saves the account and conversion action IDs, then presses **Connect**.

Gmail access is limited to reading and sending (`gmail.readonly`, `gmail.send`). Google reviews apps that ask
strangers for these scopes. Without Google Workspace the app cannot be Internal; add each person as a test user instead,
and expect to connect again every week. Another Google app later means that everyone connects again.

**One mailbox for the team.** Someone who may manage integrations connects the company's address and turns on **Let the
team use this mailbox**. Everyone then sends from it with their own login, under their own name, also people whose own
address is not in your Google Workspace. The team sees its email only on leads and deals they can open; other mail stays
with the person who connected it. The database allows one shared mailbox.

The first sync reads the last 30 days. After that the worker looks for new mail every two minutes.

**Disconnecting a mailbox** removes its emails from the CRM for everyone, with their files, timeline lines and
notifications. Gmail itself is not changed, and leads and contacts stay. Connecting again reads the last 30 days. Turning
off a user erases only the access, so the emails on the team's leads stay. Backups hold removed email until they expire.

Lead forms, the webhook and conversion uploads are described in [LEAD_CAPTURE.md](LEAD_CAPTURE.md).

## Connecting Meta lead ads and WhatsApp

Both need a Meta app of type *Business* and a system user in Meta Business settings. A system user's token does not
expire and does not depend on one employee.

1. Give the system user access to the page (lead ads) or the WhatsApp account, and create a token for the app with
   the permissions named under **Access token** on the integration's page.
2. Fill in the settings. Press **Create a key** for the verify token and copy it. Saving checks the access and asks Meta to
   send this page's or account's events to the app.
3. In the Meta app, open Webhooks. Choose *Page* and the field `leadgen`, or *WhatsApp Business Account* and the field
   `messages`. Paste the webhook address and the verify token from the CRM.

An app that is not published receives only test events from Meta.

**Lead ads.** Name, email, phone, company and job title fill their fields by themselves. The integration's page lists
the forms and lets an admin choose a field for every other question; the rest goes into the description. Webhooks are
the fast path. Every 15 minutes a sync looks for leads that did not arrive; the first one reads the last 7 days.

**WhatsApp.** A message joins the newest open lead with that number. A new number becomes a lead. Free text is
possible for 24 hours after the person's last message, then only approved templates. Templates with a picture, a
variable in the heading or a variable link are not offered. Photos, voice messages and files are shown as a note that
they exist, and are read in WhatsApp. People who hide their number can write, and are recognised, but the CRM can
only answer them when the lead has a number.

## Connecting Twilio

1. Enter the account SID, auth token and a Twilio number in the settings.
2. In Twilio, open the number and enter the webhook address under **Call status changes**, with HTTP POST. Leave
   **A call comes in** as it is: Twilio keeps deciding who answers.
3. Everyone who starts calls adds their own phone number in their profile. It rings first, then the customer's.

Unknown callers become leads unless that is turned off. Recording is off by default: in many places everyone on the
call has to agree. Recordings stay with Twilio. The CRM fetches one when somebody who may open the record plays it.

Requests signed with Twilio's shared keys are not supported yet, only those signed with the auth token.

## Writing a connector

1. Create `packages/connectors/<name>` with `package.json` and `tsconfig.json` copied from `gmail`. It may import
   `@pentacrm/connector-sdk` and `@pentacrm/domain` only; ESLint enforces this.
2. Export one `defineConnector<Settings>({ ... })`:

   | Part | Purpose |
   | --- | --- |
   | `key`, `version`, `name`, `description`, `category` | Identity |
   | `scope` | `workspace` for one shared connection, `user` for one per person |
   | `capabilities` | What the Integrations page offers, such as `sync` |
   | `configFields` | Draws the settings form. `secret` fields are encrypted and never shown again |
   | `config` | A strict Zod schema for the settings that are not secret |
   | `path` | Optional. Its own address, when the shared webhook address does not fit, as for the website forms API |
   | `oauth` | Optional. The SDK handles consent, PKCE, renewal and revoking |
   | `live` | The real operations. `check` is required |
   | `demo` | The same operations without the network |

3. Add it to `packages/connectors/registry/src/index.ts`. Nothing else changes.

A second mail provider implements `EmailOperations` (`readPage`, `readAttachment`, `send`) and the inbox works with it.

A connector that receives events implements `webhooks`: `receive` proves who sent the request, `challenge` answers a
service that first asks whose address it is, and `sample` makes a test event. The address is `/api/v1/webhooks/<key>`.
`events.fetch` finds what a webhook missed. The CRM stores each event once, answers, and processes it in the worker.

What the events mean is one of these. Each works with the existing screens:

| Operations | For |
| --- | --- |
| `leads` (`read`, `forms`) | An advertising platform's lead forms |
| `messages` (`read`, `send`, `templates`) | A messaging service |
| `calls` (`read`, `start`, `readRecording`) | Another phone provider |
| `conversions` (`settings`, `upload`, `status`) | Reporting results to an ad platform |

### Rules

- Call the service only through `session.http`. It adds the time limit, the size limit and answer validation.
- Throw `ProviderError` with the right kind. `auth` asks the person to connect again. `rate_limit` and `temporary`
  are retried by the queue with growing delays, honouring `Retry-After`. `rejected` is final.
- Its message is shown to people. Never put a token, an address or the service's raw answer in it.
- Do not log. Do not keep state between calls: return a cursor instead.
- Make repeating safe. Jobs run again after a crash, so return the provider's own IDs and look for earlier results
  before sending twice.
- Test against a fake `fetch`, including refusals, expired access and pagination.
- Add its logo as an SVG in `apps/web/public/integrations` and name it in `apps/web/components/connector-logo.tsx`.
