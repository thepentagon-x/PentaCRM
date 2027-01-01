# Lead capture

Every source ends in the same service, `createLeadIn` in `packages/application/src/leads.ts`. It checks for
duplicates, saves the lead with its history, and raises the same events. Leads that look like an existing
person are kept and flagged for review. They are never merged by themselves.

A lead that arrives by itself and still has nobody assigned after a minute is reported to managers and admins, once. The minute
leaves an automation time to assign it.

## Website form

1. In Settings, Lead forms, build a form and add your website under **Websites that may use this form**.
2. Publish it and paste the embed code where the form should appear:

   ```html
   <script src="https://crm.example.com/embed.js" data-pentacrm-form="form_abc123" defer></script>
   ```

3. Put the same script, without `data-pentacrm-form`, on the other pages. It draws nothing there. It remembers
   which ad or link brought the visitor, so the form can send it later.

| Attribute | Use |
| --- | --- |
| `data-pentacrm-form` | The form to draw |
| `data-target` | A CSS selector for the place to draw it. Without it: after the script |
| `data-cookie-domain` | For example `example.com`, to remember visitors across subdomains |
| `data-wait-for-consent` | Store nothing until the visitor agrees |

The form uses the styles of your page. Its classes start with `pentacrm-`.

### Your site and the CRM on different domains

This is the normal case. The script loads from the CRM and sends answers to it, and the CRM accepts them only from
the websites on the form's list. The cookies belong to **your** site, because the script runs in your page. If your
site has a Content Security Policy, allow the CRM in `script-src` and `connect-src`.

When both share one address, nothing needs to be listed. `FORM_ALLOWED_ORIGINS` adds websites to every form.

### What is remembered

| Cookie | Holds |
| --- | --- |
| `penta_first` | The first visit: click IDs, UTM values, landing page, referrer and time |
| `penta_last` | The latest visit that came from an ad, a tagged link or another site |
| `penta_gclid` | The latest Google click ID. Sent when the latest visit had none |

They last 90 days and use `SameSite=Lax`, `Path=/` and, on HTTPS, `Secure`. They cannot be `HttpOnly`, because the
script has to read them. Addresses are stored without their query, which can hold personal data. Safari may delete
cookies set by scripts sooner.

### Consent

The CRM never assumes consent. Tell the script what your own banner learned, on every page:

```js
PentaCRM.consent({ storage: true, adUserData: true, adPersonalization: false });
```

`storage` allows the cookies. The other two are saved with the lead and passed to Google. Leave out what you did not
ask. Without a recorded yes to `adUserData`, a conversion waits instead of being sent.

### Your own form

Hidden inputs named `gclid`, `gbraid`, `wbraid`, `utm_*`, `landing_page` or `referrer` are filled in on any form of the
page, if they are empty. To send answers from your own form:

```js
PentaCRM.submit('form_abc123', { fullName: 'Ana Silva', email: 'ana@example.org' })
  .then((result) => show(result.message))
  .catch((error) => show(error.fields));
```

## REST

`POST /api/v1/public/forms/<form key>/submissions` needs no session. From a server, leave out the `Origin` header.

```json
{
  "submissionKey": "a-new-random-text-for-each-answer",
  "values": { "fullName": "Ana Silva", "email": "ana@example.org", "cf_budget": 5000 },
  "firstTouch": { "utm_source": "newsletter", "landing_page": "https://www.example.com/", "at": "2026-05-01T10:00:00Z" },
  "lastTouch": { "gclid": "Cj0KCQ", "utm_campaign": "Spring" },
  "consent": { "adUserData": true, "adPersonalization": false }
}
```

Repeat a request with the same `submissionKey` when you are not sure it arrived: it adds nothing the second time.
A refused answer lists the reasons by field in `error.details.fields`. Each address may send `RATE_LIMIT_FORMS`
answers a minute.

## Website forms API

For forms you already have, with a server of their own. One address and one key serve every form, now
and later. Nothing is set up per form.

1. In Settings, Integrations, Website forms API, press **Create a key**, copy it and save.
2. Let the server behind the forms send each submission to `/api/v1/submissions` with the key in `x-api-key`
   (or `Authorization: Bearer`). Never put the key in a web page: visitors could read it. The API answers no other
   website's scripts.

### POST: add a submission

```bash
curl -X POST http://localhost:3100/api/v1/submissions \
  -H 'content-type: application/json' -H 'x-api-key: YOUR-API-KEY' \
  -d '{
    "submissionId": "a-1001", "formType": "contact_us", "source": "Referral",
    "name": "Ana Silva", "email": "ana@example.org", "phone": "", "message": "Please call me.",
    "utm_source": "google", "utm_medium": "cpc", "utm_campaign": "Spring", "gclid": "Cj0KCQ",
    "budget": 5000, "services": ["SEO", "Design"]
  }'
```

Send any JSON object, or `application/x-www-form-urlencoded`, up to 100 KB and 500 filled fields. Nothing is required. A blank,
null or missing value counts as not given, and an unusable one is kept as text instead of being refused.

| Sent as (upper case, spaces, `_` and `-` do not matter) | Goes to |
| --- | --- |
| `name`, `fullName`, or `firstName` and `lastName` | Name. Without one: the email, the phone or "Unknown" |
| `email`, `phone` or `mobile`, `company`, `jobTitle` | The same field. An email address that cannot work goes in the description |
| `message`, `comments`, `enquiry`, `description` | Description |
| `source` | The source with that name in Settings, Sources. Otherwise "Website form", with the name in the description |
| `formType`, `formName`, `formId` | The description and the timeline |
| `utm_*`, `gclid`, `gbraid`, `wbraid`, `landingPage`, `referrer` | The visit under Attribution |
| `campaign`, `campaignId`, `adGroup`, `adPlatform` | Campaign. A new one is added only when the ad platform is known |
| `submittedAt` as `2026-05-01T10:00:00Z` or milliseconds | Enquiry date |
| `consent.adUserData`, `consent.adPersonalization`: `true` or `false` | Consent. Left out means not specified |
| The key or label of a lead custom field | That custom field, if the value fits its type |
| Anything else | The description, as "Budget: 5000". A text over 5,000 characters is also kept whole in a note |

Objects such as `data`, `extraData` or `fields` are opened, and so are lists of `{ "name", "value" }`.

| Answer | Meaning |
| --- | --- |
| 201 | The lead was added. `leadId` is its ID |
| 200 | This `submissionId` was already added for this form. Nothing changed |
| 202 | Stored. `status` is `waiting` (the lead follows) or `failed` (an admin can process it again on the page) |
| 400 | Not one JSON object, or too many fields |
| 401, 404 | The key is wrong, or the integration is not connected |
| 413, 429 | Too large, or more than `RATE_LIMIT_WEBHOOKS` requests a minute |

Send a `submissionId` (or an `Idempotency-Key` header, or MongoDB's `_id`) and repeat the request when you are not sure it
arrived. Without one, every request is a new submission. Submissions are remembered for 30 days.

### GET: what arrived

`GET /api/v1/submissions` lists the submissions of the last 30 days, newest first: the form, the source, the names of the
filled fields, the status and the lead ID. It does not return what people wrote, so a lost key exposes no personal data.
Filter with `formType`, `source` and `submissionId`, and page with `page` and `pageSize` (at most 100). Blank or unusable
values are ignored.

## Google Ads lead forms

1. In Settings, Integrations, Google Ads lead forms, press **Create a key**, copy it and save.
2. In Google Ads, open the lead form's **Webhook integration**. Paste the webhook address shown in the CRM and the
   same key, then press **Send test data**. The CRM saves it as a lead tagged Test, which is never reported to Google.

The CRM answers at once and processes the event in the background. Google can deliver a lead twice: the second one is
ignored, by `lead_id`. The integration's page lists each event with its result and lets an admin process a failed one again.

To try it by hand, replace the key and send:

```bash
curl -X POST http://localhost:3100/api/v1/webhooks/google-ads-lead-forms \
  -H 'content-type: application/json' \
  -d '{
    "lead_id": "sample-0001",
    "google_key": "YOUR-WEBHOOK-KEY",
    "is_test": true,
    "form_id": 40000000000,
    "campaign_id": 123456789,
    "gcl_id": "sample-click-id",
    "api_version": "1.0",
    "lead_submit_time": "2026-05-01T10:00:00Z",
    "user_column_data": [
      { "column_id": "FULL_NAME", "string_value": "Sample Person" },
      { "column_id": "EMAIL", "string_value": "sample.person@example.com" },
      { "column_id": "PHONE_NUMBER", "string_value": "+12025550123" }
    ]
  }'
```

## Reporting conversions to Google Ads

When a lead first becomes Qualified or Not Qualified, or is first won, the CRM records a conversion and sends it through Google's
Data Manager API. Going back and returning does not make a second one.

1. In Google Ads, create a conversion action for each milestone with the source **Import, from clicks**. Copy the number
   after `ctId=` in its address. That is the conversion action ID. The name of the action is not used.
2. Fill in Settings, Integrations, Google Ads conversions, and connect. It starts in **Test only** mode.
3. Send a conversion, check that Google accepts it, then switch to **Live**.

**Not Qualified** is for leads that were never right: spam, a wrong number, another service or area. A real prospect who
chose someone else is Closed Lost, which is not reported. Google has no signal for a bad lead, so it gets a conversion
action of its own, always with the value 0. Keep that action **Secondary** in Google Ads: it then shows which campaigns
bring such leads. As Primary, bidding would look for more of them. What steers bidding is Qualified and Closed Won.
Nothing that Google recorded can be taken back from the CRM.

| Status | Meaning |
| --- | --- |
| Pending | Waiting for its time, or for the next attempt |
| Processing | Being sent now |
| Submitted | Google took it and is still processing. Not confirmed |
| Succeeded | Google confirmed it |
| Failed | Google refused it, or the attempts ran out |
| Requires attention | Someone has to do something first, such as record consent. The reason says what |

Google is asked for the result after 30 minutes, then less and less often for a day. Email addresses and phone numbers
are sent only as SHA-256 hashes. Click IDs are sent as they are. Leads made by the demo are never sent.
