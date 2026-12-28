# Automations and scheduled reports

An automation has a trigger, conditions about the lead, and steps. It is built under **Automations** by people whose
role allows it.

## Who may build one

An automation works on every lead, so its author needs the same rights by hand: *Create and edit automations*, *See
every lead* and *Create and edit records*. Assigning leads and calling a webhook also need the right to assign and to
export. This is checked when an automation is saved and when it is turned on.

A run has few rights, whoever built it: read leads, change them, assign them. It cannot delete, export or change
settings. There is no step that runs code, and texts can only be filled in with `{{lead.fullName}}`,
`{{lead.company}}`, `{{lead.email}}`, `{{lead.phone}}` and `{{owner.name}}`.

## How a run works

1. A change to a lead saves an event in the same transaction. The worker moves events to the queue.
2. Every automation with that trigger whose conditions match gets one row in `AutomationExecution`. The event's ID is
   part of its key, so an event that arrives twice starts nothing new.
3. Each step is saved in one transaction together with the run's progress. A crash, a retry or a second worker cannot
   repeat it. An "only if" step puts its chosen branch into the run's own list of steps.
4. A wait, or a problem worth another try, stores the time to continue. A timer picks up due runs every 15 seconds.

Temporary problems are tried five times with growing waits. A broken rule, such as a missing lost reason, fails at
once with the reason. **Try again from this step** continues a failed run without repeating what was done.

Turning an automation off also ends its waiting runs. Editing it does not change runs that have started. Automations
that set off each other stop after five rounds, and the history says so.

Schedules use the workspace's time zone and run at most every 15 minutes, once for each matching lead. After an
outage a missed time runs once.

## Email

Email leaves from the mailbox of the person the lead is assigned to, and only if that person allowed it in their
profile. The history and the audit log name the automation. Within 24 hours of one run writing to a lead, no other
run of the same automation writes to it. The mail is marked as automatic, and automatic replies, newsletters and
bounces never start an automation, so two programs cannot keep answering each other.

## Webhooks

Leads are sent out only while the person who last saved the automation, or turned it on, may still export them.

The lead is sent as JSON to a public `https://` address. Private and local addresses are refused, also when a public
name leads to one, and redirects are not followed. A delivery can arrive more than once. `X-PentaCRM-Delivery` stays
the same, so the receiver can recognise a repeat. The address may hold a secret: only people who can build
automations see it, and the run history shows just the host name. Requests are not signed yet.

## Scheduled reports

On the Reports page anyone can ask to be told daily, weekly or monthly, at 8:00, that a report is ready. The figures
are counted with that person's access at that moment, and the notification links to the finished period.
