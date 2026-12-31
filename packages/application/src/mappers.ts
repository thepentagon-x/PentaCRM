import type * as c from '@pentacrm/contracts';
import type { Prisma } from '@pentacrm/database';
import type { Ctx } from './context';
import { dayOrNull, iso, isoOrNull, ownScope, ref } from './context';
import { customInclude, customOut } from './custom-fields';

export const OPEN_TASK = { status: { in: ['BACKLOG', 'TODO', 'IN_PROGRESS'] } } satisfies Prisma.TaskWhereInput;
const person = { select: { id: true, name: true } } as const;
/** Private notes count only for the person who wrote them. */
export const visibleNotes = (ctx: Ctx): Prisma.NoteWhereInput => ({
  OR: [{ isPrivate: false }, ...(ctx.actor.userId ? [{ authorId: ctx.actor.userId }] : [])],
});

/** Activity of private notes and private mail is shown only to its own person. */
export const visibleActivity = (ctx: Ctx): Prisma.ActivityWhereInput => ({
  OR: [{ isPrivate: false }, ...(ctx.actor.userId ? [{ actorId: ctx.actor.userId }] : [])],
});

export const leadListInclude = (ctx: Ctx) =>
  ({
    source: person,
    campaign: person,
    owner: person,
    stage: true,
    tags: { include: { tag: true }, orderBy: { tag: { name: 'asc' } } },
    _count: { select: { tasks: { where: OPEN_TASK }, notes: { where: visibleNotes(ctx) } } },
    ...customInclude,
  }) satisfies Prisma.LeadInclude;
type LeadRow = Prisma.LeadGetPayload<{ include: ReturnType<typeof leadListInclude> }>;

export const stageOut = (s: { id: string; name: string; color: string; category: string; position: number }) => ({
  id: s.id,
  name: s.name,
  color: s.color as c.Color,
  category: s.category as c.StageCategory,
  position: s.position,
});

export const leadOut = (l: LeadRow): c.LeadListItem => ({
  id: l.id,
  number: l.number,
  fullName: l.fullName,
  email: l.email,
  phone: l.phone,
  company: l.company,
  source: l.source,
  campaign: l.campaign,
  adPlatform: l.adPlatform,
  owner: l.owner,
  stage: stageOut(l.stage),
  dealValue: l.dealValue?.toNumber() ?? null,
  currency: l.currency,
  expectedCloseDate: dayOrNull(l.expectedCloseDate),
  followUpAt: isoOrNull(l.followUpAt),
  enquiredAt: iso(l.enquiredAt),
  tags: l.tags.map(({ tag }) => ({ id: tag.id, name: tag.name, color: tag.color as c.Color })),
  aiLabel: l.aiLabel as c.AiLabel | null,
  aiReason: l.aiReason,
  openTasks: l._count.tasks,
  notesCount: l._count.notes,
  version: l.version,
  archivedAt: isoOrNull(l.archivedAt),
  createdAt: iso(l.createdAt),
  updatedAt: iso(l.updatedAt),
  customFields: customOut(l.customValues),
});

export const dealListInclude = (ctx: Ctx) =>
  ({
    organization: person,
    contact: { select: { id: true, fullName: true } },
    owner: person,
    stage: true,
    _count: { select: { tasks: { where: OPEN_TASK }, notes: { where: visibleNotes(ctx) } } },
  }) satisfies Prisma.DealInclude;
type DealRow = Prisma.DealGetPayload<{ include: ReturnType<typeof dealListInclude> }>;

export const personRef = (p: { id: string; fullName: string } | null) => p && { id: p.id, name: p.fullName };

export const dealOut = (d: DealRow): c.DealListItem => ({
  id: d.id,
  number: d.number,
  name: d.name,
  organization: ref(d.organization),
  contact: personRef(d.contact),
  owner: d.owner,
  leadId: d.leadId,
  value: d.value?.toNumber() ?? null,
  currency: d.currency,
  expectedCloseDate: dayOrNull(d.expectedCloseDate),
  stage: stageOut(d.stage),
  probability: d.probability,
  openTasks: d._count.tasks,
  notesCount: d._count.notes,
  version: d.version,
  archivedAt: isoOrNull(d.archivedAt),
  createdAt: iso(d.createdAt),
  updatedAt: iso(d.updatedAt),
});

/** Counts cover only records the actor may see, so they never hint at hidden ones. */
export const contactInclude = (ctx: Ctx) =>
  ({
    organization: person,
    _count: {
      select: {
        leads: { where: { archivedAt: null, ...ownScope(ctx) } },
        deals: { where: { archivedAt: null, ...ownScope(ctx) } },
      },
    },
  }) satisfies Prisma.ContactInclude;
type ContactRow = Prisma.ContactGetPayload<{ include: ReturnType<typeof contactInclude> }>;
export const contactOut = (x: ContactRow): c.ContactListItem => ({
  id: x.id,
  fullName: x.fullName,
  email: x.email,
  phone: x.phone,
  jobTitle: x.jobTitle,
  organization: x.organization,
  leadCount: x._count.leads,
  dealCount: x._count.deals,
  archivedAt: isoOrNull(x.archivedAt),
  createdAt: iso(x.createdAt),
  updatedAt: iso(x.updatedAt),
});
