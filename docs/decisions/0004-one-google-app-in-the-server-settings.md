# 4. One Google app, in the server's settings

Gmail and Google Ads used to ask an admin for a client ID and secret in the browser, once for each. They identify our
installation to Google, not a person's account, so one app is enough and it changes about as often as the domain name.

`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are now read from the environment, like `ENCRYPTION_KEY` and `SMTP_URL`.
People only press **Connect**. The secret is used for the sign-in with Google. It is never written to the database,
given to a connector or returned by the API.

Access to accounts, and secrets typed into the CRM, are still stored only through `SecretBox`.

Only one company uses the installation, so the app can be **Internal** to its Google Workspace, which needs no review by
Google. Selling the CRM to others would need Google's verification, because reading Gmail is a restricted scope.

Changing to another Google app ends all existing access. Everyone has to connect again.
