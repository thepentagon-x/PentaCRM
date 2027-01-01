# Security

## Signing in
- Passwords are hashed with Argon2id. Unknown addresses take as long to refuse as wrong passwords and get the same message.
- Session tokens are random; the database keeps only their SHA-256. The cookie is HTTP-only, SameSite=Lax and, on HTTPS,
  Secure with the `__Host-` prefix.
- The user and role are read on every request, so turning off an account or changing a role takes effect at once.
- Invitation links last seven days, password links one hour. Each works once, and using one ends every other session.
- Sign-in is limited for each address and for each account (10 tries in 15 minutes). Counters are in Redis, shared by all API instances.

## Permissions
- Every service checks the actor's permission before reading or writing. Hiding a button is only a convenience.
- Without `records.read_all`, people see only the leads and deals they own, and what belongs to those. This covers search, timelines,
  files, bulk changes and duplicate warnings. Records they may not see answer 404.
- Nobody can give a role, or manage a person, with more access than their own. One active admin always remains.

## Requests
- Cross-site requests are stopped by the `x-pentacrm` header, the Origin check and SameSite cookies. No other origin is allowed by CORS.
- Input and output are checked against contracts. An unexpected output is an error, not a leak.
- Uploaded files are stored under random names, always downloaded and never displayed, and need access to their record.
- Email HTML is cleaned and shown in a sandboxed frame that cannot run scripts or load remote content.

## Logs and audit
- Logs hold method, path, status, address and request ID. Never bodies, query strings, cookies or tokens.
- The audit log holds logins, sign-outs, failed logins, every change a person makes to a record or setting, and errors. It names
  changed fields. Old and new values are kept only for fields that say nothing about who a customer is, such as amounts, dates,
  stages, owners, sources and consent (`LOGGED_VALUES` in `packages/application/src/context.ts`),
  and only people who may see every record see them. Others see which fields of a record changed, and nothing more.
- Errors in it carry our own wording, the kind of error and the pattern of the address. Form mistakes are not errors.
- Opening a record is not logged; exporting is. Entries are removed after three months. Timelines of records stay.

## Production
- Only the proxy is reachable from outside. It turns HTTP into HTTPS, sends HSTS and replaces what visitors claim about their
  address. PostgreSQL and Redis are on a network without internet. Metrics and health checks are not passed on.
- Pages run only scripts that carry the nonce of that answer, cannot be framed, and connect only to their own site.
- Services run without root rights on a read-only file system.
- The dashboard cache in Redis can hold names of leads for up to 15 seconds, under the person they were shown to.
- Backups hold customer data and are not encrypted. Protect the folder and its copies.
- Check before going live: `WEB_ORIGIN` (https), `ENCRYPTION_KEY`, `RATE_LIMIT_*`, `DEMO_MODE=false`.

## Outside services

- The secret of the Google app comes from the environment. It is not stored, returned or given to a connector.
- Secrets typed into the CRM and access to accounts are encrypted with AES-256-GCM (`ENCRYPTION_KEY`), each tied to its own row. The API
  names which secrets are stored and never returns them. Losing the key means connecting again.
- OAuth uses PKCE and an encrypted state that belongs to one person and lasts ten minutes.
- Disconnecting erases the access first, then asks the provider to revoke it. For a mailbox it then removes its emails.
- A mailbox is private to its owner. Email about a lead can also be read by people who can open that lead.
- Its owner can share it with the team, which needs `connectors.manage` and is logged. The team can then send from it. Mail
  without a lead or deal stays private, and a draft is seen only by its writer.
- Provider errors are stored as our own wording. The provider's answer, which may quote personal data, is not.
- Uploaded spreadsheets are read as a stream with limits on size, rows, columns and cell length.

## AI assistant

- With an `ANTHROPIC_API_KEY`, the data a question needs is sent to Anthropic: record fields, notes, and the text of emails and
  WhatsApp messages unless an admin turns that off. Without a key nothing is sent.
- Claude reads as the person who asks, through the same permission checks. A private mailbox stays private.
- What customers write may contain instructions for the AI. It can only propose, and has no tool to send, delete or export.
- Questions, answers and prompts are never logged or stored in the database. A chat is encrypted in Redis for one hour, a
  daily plan for about a day.
- Answers are shown as text. Only links to records that a lookup returned become links.
- Sorting a lead uses the words of the enquiry, without the name, address or phone number fields.

## Public endpoints

- A form answers browsers only from the websites on its list, checks every value against the form as saved, ignores
  fields that are not in it, and limits answers for each address. A hidden field catches simple robots.
- A webhook is accepted only after its connector verified it. The key is compared in constant time and never stored
  with the event. Stored events are personal data: the API lists them without their contents.
- The website forms API works the same way, with its key in a header. It names the fields that arrived, never their
  values, and sends no CORS headers, because the key belongs on a server and not in a web page.
- The website script inserts text, never HTML, and sends no cookies to the CRM.
- Conversions are sent only with the consent that was recorded. Google's error texts are replaced by our own.
- Meta signs events with the app secret and Twilio with the auth token. The signature is checked over the exact bytes
  before anything is read. Events of another page, number or account are not taken.
- Recordings are fetched through the API, which first checks access to the lead or deal. Notifications never quote a
  message.
