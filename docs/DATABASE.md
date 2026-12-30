# Database

PostgreSQL 17 through Prisma 7. The schema is `packages/database/prisma/schema.prisma`; its comments explain individual fields.

## Conventions

- Primary keys are UUID v7, so they sort by creation time. Leads and deals also have a short `number` for people.
- Leads, deals, contacts and organizations are archived with `archivedAt`. Permanent deletion needs its own permission.
- Money is `Decimal(18,2)` with a currency code beside it.
- Notes, activities, calls and attachments point to their record with real foreign keys, not a type-and-ID pair.
- A deal shows its lead's history through `Deal.leadId`. Nothing is copied on conversion.
- JSON is used only for data whose shape varies: view settings, form fields, automation steps, provider payloads, a person's colors.

## Rules enforced by the database

| Rule                                        | How                                 |
| ------------------------------------------- | ----------------------------------- |
| One conversion per lead and milestone       | Unique key on `ConversionEvent`     |
| A provider's webhook is processed once      | Unique key on `WebhookEvent`        |
| An event runs an automation once            | Unique key on `AutomationExecution` |
| A retried form submission makes one lead    | Unique key on `FormSubmission`      |
| One first touch and one last touch per lead | Partial unique indexes              |
| One default stage per pipeline              | Partial unique indexes              |
| A custom field value has exactly one owner  | Check constraint                    |

Search uses trigram indexes (`pg_trgm`) on names, emails, phones and companies.

## Migrations

`pnpm db:migrate` applies pending migrations. `migrate:dev --name <name>` in `packages/database` creates one.

## Running it

- Each API and worker process has a pool of `DB_POOL_SIZE` connections (10).
- Every list is limited and has the ID as its last sort key, so pages do not overlap.
- Backup, restore and what is removed after a while: [DEPLOYMENT.md](DEPLOYMENT.md).

## Entity relationships

### Leads and people

```mermaid
erDiagram
  LeadStage ||--o{ LeadStageTransition : "from"
  LeadStage ||--o{ LeadStageTransition : "to"
  LeadSource |o--o{ Lead : "source"
  Campaign |o--o{ Lead : "campaign"
  User |o--o{ Lead : "owner"
  User |o--o{ Lead : "createdBy"
  LeadStage ||--o{ Lead : "stage"
  Contact |o--o{ Lead : "contact"
  Organization |o--o{ Lead : "organization"
  Lead ||--o{ LeadTouch : "lead"
  Campaign |o--o{ LeadTouch : "campaign"
  Lead ||--o{ LeadTag : "lead"
  Tag ||--o{ LeadTag : "tag"
  Lead ||--o{ LeadStageHistory : "lead"
  LeadStage |o--o{ LeadStageHistory : "fromStage"
  LeadStage ||--o{ LeadStageHistory : "toStage"
  User |o--o{ LeadStageHistory : "changedBy"
  Lead ||--o{ LeadAssignment : "lead"
  User |o--o{ LeadAssignment : "user"
  User |o--o{ LeadAssignment : "assignedBy"
  Lead ||--o{ DuplicateMatch : "lead"
  Lead ||--o{ DuplicateMatch : "existingLead"
  User |o--o{ DuplicateMatch : "reviewedBy"
  Organization |o--o{ Contact : "organization"
```

### Deals, work and history

```mermaid
erDiagram
  User |o--o{ Lead : "owner"
  User |o--o{ Lead : "createdBy"
  Lead |o--o{ Deal : "lead"
  User |o--o{ Deal : "owner"
  User |o--o{ Deal : "convertedBy"
  DealStage ||--o{ Deal : "stage"
  Deal ||--o{ DealStageHistory : "deal"
  DealStage |o--o{ DealStageHistory : "fromStage"
  DealStage ||--o{ DealStageHistory : "toStage"
  User |o--o{ DealStageHistory : "changedBy"
  User |o--o{ Task : "assignee"
  User |o--o{ Task : "createdBy"
  Lead |o--o{ Task : "lead"
  Deal |o--o{ Task : "deal"
  User |o--o{ Note : "author"
  Lead |o--o{ Note : "lead"
  Deal |o--o{ Note : "deal"
  User |o--o{ Comment : "author"
  Lead |o--o{ Comment : "lead"
  Deal |o--o{ Comment : "deal"
  Comment ||--o{ CommentMention : "comment"
  User ||--o{ CommentMention : "user"
  User |o--o{ Activity : "actor"
  Lead |o--o{ Activity : "lead"
  Deal |o--o{ Activity : "deal"
  User |o--o{ CallLog : "user"
  Lead |o--o{ CallLog : "lead"
  Deal |o--o{ CallLog : "deal"
  User |o--o{ Attachment : "uploadedBy"
  Lead |o--o{ Attachment : "lead"
  Deal |o--o{ Attachment : "deal"
```

### Communication and integrations

```mermaid
erDiagram
  ConnectorConnection |o--o{ EmailThread : "connection"
  Lead |o--o{ EmailThread : "lead"
  EmailThread ||--o{ EmailMessage : "thread"
  Lead |o--o{ Message : "lead"
  LeadForm ||--o{ FormSubmission : "form"
  Lead |o--o{ FormSubmission : "lead"
  ConnectorConnection ||--o{ ExternalIdentity : "connection"
  ConnectorConnection |o--o{ WebhookEvent : "connection"
  Lead |o--o{ ConversionEvent : "lead"
  ConversionEvent ||--o{ ConversionUploadLog : "conversion"
```

### Access, customisation and system

```mermaid
erDiagram
  Role ||--o{ User : "role"
  Team ||--o{ TeamMember : "team"
  User ||--o{ TeamMember : "user"
  User ||--o{ Session : "user"
  User ||--o{ UserToken : "user"
  CustomFieldDefinition ||--o{ CustomFieldValue : "definition"
  User ||--o{ SavedView : "owner"
  Automation ||--o{ AutomationExecution : "automation"
  User |o--o{ ImportJob : "createdBy"
  User |o--o{ AuditLog : "actor"
  User ||--o{ Notification : "user"
  User |o--o{ AiUsage : "user"
```

Standalone tables: `Workspace`, `WebhookDelivery`, `OutboxEvent`, `IdempotencyKey`.

## Seed, reset and tests

- `pnpm db:seed` adds what every workspace needs (roles, stages, sources). It can run again and keeps changes made by admins.
  With `DEMO_MODE=true` and no records yet, it also adds 72 fictional leads and their history.
- `pnpm demo:reset` deletes the CRM records (leads, deals, contacts, tasks, email and their history) and adds the demo records
  again. Settings, roles, users, stages, custom fields, forms, automations and integrations stay. It runs only when
  `DEMO_MODE` is true, the database is on this computer and named `pentacrm`, and its tables are PentaCRM's. If accounts exist
  that are not demo accounts, it stops unless `--force` is given.
- `pnpm test` migrates `pentacrm_test`, then each test file works in its own temporary copy, so files can run at the same time.
