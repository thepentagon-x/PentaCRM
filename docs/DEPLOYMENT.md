# Deployment

One server with Docker runs everything: proxy with HTTPS, two copies each of web, API and worker, PostgreSQL, Redis and
nightly backups. The files are `compose.prod.yml` and `Dockerfile` in `infrastructure/docker`, and the proxy's in
`infrastructure/nginx`.

## First start

You need Docker with Compose v2, about 4 GB of memory, ports 80 and 443 open, and a domain name that points to the server.

```sh
cp infrastructure/production.env.example .env.production   # fill in; the comments show how to make the secrets
alias crm='docker compose --env-file .env.production -f infrastructure/docker/compose.prod.yml'
crm up -d --build --wait
```

This builds the images, applies the migrations, adds roles, stages and sources, creates the administrator from
`ADMIN_EMAIL` and `ADMIN_PASSWORD` (at least 12 characters), and gets a certificate. If it stops, `crm logs migrate` says why. Afterwards empty those two values, sign in and change the
password. Keep a copy of `ENCRYPTION_KEY` somewhere other than this server.

The project is called `pentacrm-prod` and has its own networks and volumes, so it does not touch development or other
projects. Set `PROJECT_NAME`, `HTTP_PORT`, `HTTPS_PORT` or `FRONT_SUBNET` if they clash with something.

To try it on your own computer, use `SITE_ADDRESS=localhost`, `HTTPS_PORT=8443`, `HTTP_PORT=8480` and
`WEB_ORIGIN=https://localhost:8443`. The browser warns about the certificate, because the proxy made it itself. The first start needs the internet for that.

For a domain name, Nginx gets a certificate from Let's Encrypt and renews it. By starting it you accept their terms. It needs
port 80 open from the internet. `crm logs proxy` says what is wrong if the page does not open within a minute.

## On a server with other sites

When another web server already holds ports 80 and 443, that one keeps the certificate and passes requests on.
`compose.behind.yml` then opens one port, reachable only from the server itself, and limits the memory.

1. Set `HTTP_PORT` in `.env.production` to a free port, such as 8480, one replica of each, and a `BACKUP_DIR` elsewhere.
2. Give the other web server a site like this. Never let it serve the project folder itself, which holds the secrets.

   ```nginx
   location / {
     proxy_pass http://127.0.0.1:8480;
     proxy_set_header Host $host;
     # Replaces what the visitor claims. Behind Cloudflare, restore the address with the realip module first.
     proxy_set_header X-Forwarded-For $remote_addr;
     proxy_read_timeout 300s;
   }
   ```

3. Clone the repository, write `.env.production`, and run `infrastructure/server/deploy.sh now`.

The server does not build anything, which would take memory from the other sites. GitHub builds the images after each push
to `master` and puts them in the release `images`, which the server can read without a key because the repository is public.

**Automatic updates.** Copy `pentacrm-deploy.service` and `pentacrm-deploy.timer` from `infrastructure/server` to
`/etc/systemd/system`, adjust the user and folder, and run `systemctl enable --now pentacrm-deploy.timer`. Every two
minutes the server looks at `master`. A new version goes online when its checks on GitHub have passed, after a backup.
If one fails, the old version keeps running where it can and the next one is tried. `journalctl -u pentacrm-deploy` tells
why. The server only reads from GitHub: do not change files on it, or updates stop with a message.

## Updating

```sh
crm exec backup sh /backup.sh now
git pull && crm up -d --build --wait
```

Migrations run before the new version starts. Compose replaces the copies of a service together, so expect a few
seconds in which the proxy holds requests back. It does so for 8 to 12 seconds, then answers 503. A change that was
already handed to a stopping copy also gets 503 and is not sent again, so nothing is done twice. To go back a version, check out the old one and run `up` again. If its
migrations differ, restore the backup as well.

## Running more copies

Set `WEB_REPLICAS`, `API_REPLICAS` or `WORKER_REPLICAS` and run `crm up -d`. The proxy finds new copies within two seconds.
All copies share PostgreSQL, Redis and the `uploads` volume, and keep nothing to themselves. Keep
(API + worker copies) x `DB_POOL_SIZE` below PostgreSQL's limit of 100 connections.

For more than one server, give every copy the same `DATABASE_URL`, `REDIS_URL`, `ENCRYPTION_KEY` and a shared folder for
`UPLOAD_DIR`, and point the proxy at all of them.

| Address | Answers | Use it for |
| --- | --- | --- |
| API `:4100/health/live` | The process runs | Restarting |
| API `:4100/health/ready` | It reaches the database and Redis | Sending traffic |
| Worker `:4101/` | It reaches the database and Redis | Restarting |
| API `:4100/metrics`, worker `:4101/metrics` | Numbers for Prometheus | Monitoring |

The proxy passes only `/api` to the API, so none of these can be reached from outside. A copy that is told to stop finishes
its requests or jobs first. A request that finds a stopped copy goes to another one.

## Backup and restore

Every night at `BACKUP_HOUR` (UTC) the database and uploaded files are saved to `BACKUP_DIR`, checked, and kept for
`BACKUP_DAYS`. A failed night is logged as `BACKUP FAILED`. **Copy this folder to another place too**: a backup on the same
disk is lost with it. It holds customer data, so protect it like the database. `.env.production` is not part of it.

```sh
crm exec backup sh /backup.sh now          # make one now
crm exec backup sh /backup.sh list
crm exec backup sh /backup.sh check NAME

crm stop api worker                        # restoring needs the database to itself
crm exec backup sh /backup.sh restore NAME --yes
crm up -d --wait                           # also applies migrations newer than the backup
```

A restore replaces all records in one transaction, so if it fails nothing has changed. Make a backup of the current state
first. Emails, imports, conversions and automations that were waiting when the backup was made continue after the restore,
within about 15 minutes. An email is first looked up in the mailbox, so it is not sent twice. A waiting WhatsApp message is
marked as failed instead, so that a person decides. Practise a restore now and then, on a second installation with its own `PROJECT_NAME`.

## Monitoring and logs

`crm --profile monitoring up -d` adds Prometheus on `127.0.0.1:9091` of the server. It collects request times and errors,
queue lengths, failed jobs, integration states and the age of the oldest change that has not reached a queue.
`infrastructure/monitoring/alerts.yml` holds the alerts. Add an Alertmanager or Grafana address to have them sent to you.

Logs are JSON on standard output: `crm logs -f api worker`. Docker keeps five files of 20 MB for each container. Every
request has an ID, which is also in the error a person sees. Logs never hold contents, addresses of people or tokens.

Failed jobs stay in Redis for a week. Conversions, imports, webhooks and automation runs can be tried again in the CRM.

## What is removed by itself

Every six hours the worker removes expired sessions, used-up links after 30 days, stored answers for repeated requests after
a day, received webhooks and published events after 30 days, automation runs after 90 days, audit log entries (logins, changes and errors) after 92 days, AI token counts after 400 days, and files that belong to nothing
after a day. Leads, other records and their timelines are never removed.

## Settings

All limits are requests a minute: `RATE_LIMIT_API`, `RATE_LIMIT_AUTH`, `RATE_LIMIT_FORMS`, `RATE_LIMIT_WEBHOOKS`,
`RATE_LIMIT_CONNECTORS`, and `RATE_LIMIT_PROVIDERS` for calls to outside services. They are counted in Redis for all copies
together. An office behind one address shares its limit, so raise `RATE_LIMIT_API` for a large one.
`RATE_LIMIT_AI` is counted for each person. The AI also has a monthly limit in dollars, in Settings.
`ANTHROPIC_API_KEY` turns on the AI assistant ([AI.md](AI.md)).
`compose.prod.yml` lists every other setting with its default.

Behind another proxy or a CDN, the address that reaches Nginx is that proxy's. Add its range to `site.conf.template` with
`set_real_ip_from` and `real_ip_header X-Forwarded-For`, or everyone shares one rate limit. After changing a proxy file, run
`crm up -d --force-recreate proxy`.

An installation that still ran Caddy keeps an unused volume called `caddy`. Remove it once the new proxy works.
