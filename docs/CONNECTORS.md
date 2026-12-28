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

1. In Google Cloud, create a project and turn on the **Gmail API** and, for conversions, the **Data Manager API**.
2. Create an OAuth client of type *Web application*. Add the redirect address shown under the client ID field:
   `<WEB_ORIGIN>/api/v1/connectors/oauth/callback`.
3. In Settings, Integrations, save the client ID and secret. For Gmail this is done once by an admin.
4. Press **Connect**. For Gmail each person does this for their own mailbox.

Gmail access is limited to reading and sending (`gmail.readonly`, `gmail.send`). Google reviews apps that ask
strangers for these scopes; an internal Google Workspace app needs no review.

The first sync reads the last 30 days. After that the worker looks for new mail every two minutes.

Lead forms, the webhook and conversion uploads are described in [LEAD_CAPTURE.md](LEAD_CAPTURE.md).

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
   | `oauth` | Optional. The SDK handles consent, PKCE, renewal and revoking |
   | `live` | The real operations. `check` is required |
   | `demo` | The same operations without the network |

3. Add it to `packages/connectors/registry/src/index.ts`. Nothing else changes.

A second mail provider implements `EmailOperations` (`readPage`, `readAttachment`, `send`) and the inbox works with it.

A connector that receives events implements `webhooks` (`receive` proves who sent the request, `sample` makes a test
event) and what the events mean, such as `leads.read`. The address is `/api/v1/webhooks/<key>`. The CRM stores each
event once, answers, and processes it in the worker. An ad platform implements `conversions` (`settings`, `upload`,
`status`).

### Rules

- Call the service only through `session.http`. It adds the time limit, the size limit and answer validation.
- Throw `ProviderError` with the right kind. `auth` asks the person to connect again. `rate_limit` and `temporary`
  are retried by the queue with growing delays, honouring `Retry-After`. `rejected` is final.
- Its message is shown to people. Never put a token, an address or the service's raw answer in it.
- Do not log. Do not keep state between calls: return a cursor instead.
- Make repeating safe. Jobs run again after a crash, so return the provider's own IDs and look for earlier results
  before sending twice.
- Test against a fake `fetch`, including refusals, expired access and pagination.
