# REST API

Base path `/api/v1`. The full reference is generated from the code: sign in, then open `/api/docs` (or `/api/docs/json`).
Request and response shapes live in `packages/contracts` and are shared with the web app.

## Rules for every request
- **Sign in** with `POST /auth/login`. The answer sets an HTTP-only session cookie; send it with each request.
- **Website forms** are the exception: `/submissions` takes an API key instead of a session. See `LEAD_CAPTURE.md`.
- **Changes** (POST, PUT, PATCH, DELETE) need the header `x-pentacrm: 1`. Other websites cannot send it, which stops forged requests.
- **Lists** take `page`, `pageSize`, `search`, `sort` (`-` for descending) and answer `{ data, page, pageSize, total }`.
- **Filters** are JSON in `filter`, with one level of nesting:
  `{"match":"all","conditions":[{"field":"stageId","operator":"equals","value":"..."}]}`. Unknown fields are refused.
- **Repeating safely:** creating records accepts an `Idempotency-Key` header. The same key and body give the first answer again.
- **The assistant** answers `/ai/chat` with one JSON event on each line while it works, not with one JSON document.
- **Concurrent edits:** send the record's `version` with a change to get 409 instead of overwriting someone else's work.

```bash
curl -c jar -H 'x-pentacrm: 1' -H 'content-type: application/json' \
  -d '{"email":"admin@pentacrm.example.com","password":"PentaDemo!2026"}' http://localhost:3100/api/v1/auth/login
curl -b jar 'http://localhost:3100/api/v1/leads?pageSize=5&sort=-createdAt'
```

## Errors
```json
{ "error": { "code": "VALIDATION", "message": "Check the form", "details": { "fields": { "email": "…" } }, "requestId": "…" } }
```

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `VALIDATION` | Input is not valid. See `details.fields`, `details.customFields` or `details.missingFields` |
| 401 | `UNAUTHENTICATED` | No session |
| 403 | `FORBIDDEN` | Your role does not allow this |
| 404 | `NOT_FOUND` | Missing, or not yours to see. The two look the same on purpose |
| 409 | `CONFLICT`, `DUPLICATE` | Changed meanwhile, not allowed now, or a possible duplicate (`details.candidates`) |
| 429 | `RATE_LIMITED` | Too many requests |
| 502 | `UPSTREAM` | An outside service refused or did not answer. For the AI, `details` has a `title` and `message` |
| 500 | `INTERNAL` | Quote the `requestId`; the log has the rest |

## Adding an endpoint
Write the service in `packages/application`, the shapes in `packages/contracts`, then one `router(...)` entry in
`apps/api/src/routes`. Validation, the session check and the documentation follow from that entry.
