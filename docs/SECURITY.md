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
- The audit log names changed fields, not their values.

## Settings to check before going live
`WEB_ORIGIN` (https), `TRUSTED_PROXIES`, `ENCRYPTION_KEY`, `RATE_LIMIT_*`, `DEMO_MODE=false`.
