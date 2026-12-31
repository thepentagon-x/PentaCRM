/** Contacts and organizations. */
import type * as c from '@pentacrm/contracts';
import type { Prisma, Tx } from '@pentacrm/database';
import { invalid, normalizeEmail, normalizePhone, notFound, requirePermission } from '@pentacrm/domain';
import type { z } from 'zod';
import { assertParent, contactScope } from './access';
import { difference, addActivity, addAudit, iso, isoOrNull, ownScope, pageArgs, settingsOf, type Ctx } from './context';
import { customInclude, customOut, saveCustomValues } from './custom-fields';
import { contactFilter, like, orderBy, organizationFilter } from './filters';
import { contactInclude, contactOut, dealListInclude, dealOut, leadListInclude, leadOut } from './mappers';

const RECENT = { orderBy: { createdAt: 'desc' }, take: 50 } as const;
const linkedWhere = (ctx: Ctx) => ({ archivedAt: null, ...ownScope(ctx) });

// ───────────── Contacts ─────────────

export async function listContacts(
  ctx: Ctx,
  q: z.output<typeof c.contactListQuery>,
): Promise<c.Paged<c.ContactListItem>> {
  const s = q.search?.trim();
  const digits = s?.replace(/\D/g, '') ?? '';
  const where: Prisma.ContactWhereInput = {
    AND: [
      contactScope(ctx),
      { archivedAt: q.archived ? { not: null } : null },
      q.organizationId ? { organizationId: q.organizationId } : {},
      contactFilter(q.filter),
      s
        ? {
            OR: [
              { fullName: like(s) },
              { emailNormalized: like(s) },
              { organization: { name: like(s) } },
              ...(digits.length >= 4 ? [{ phoneNormalized: like(digits) }] : []),
            ],
          }
        : {},
    ],
  };
  const [rows, total] = await Promise.all([
    ctx.db.contact.findMany({ where, include: contactInclude(ctx), orderBy: orderBy(q.sort), ...pageArgs(q) }),
    ctx.db.contact.count({ where }),
  ]);
  return { data: rows.map(contactOut), page: q.page, pageSize: q.pageSize, total };
}

export async function getContact(ctx: Ctx, id: string): Promise<c.Contact> {
  const row = await ctx.db.contact.findFirst({
    where: { AND: [{ id }, contactScope(ctx)] },
    include: {
      ...contactInclude(ctx),
      ...customInclude,
      leads: { where: linkedWhere(ctx), include: leadListInclude(ctx), ...RECENT },
      deals: { where: linkedWhere(ctx), include: dealListInclude(ctx), ...RECENT },
    },
  });
  if (!row) throw notFound('Contact');
  return {
    ...contactOut(row),
    leads: row.leads.map(leadOut),
    deals: row.deals.map(dealOut),
    customFields: customOut(row.customValues),
  };
}

async function contactIdentity(tx: Tx, input: { email?: string | null; phone?: string | null }) {
  const data: Prisma.ContactUncheckedUpdateInput = {};
  if (input.email !== undefined) {
    data.emailNormalized = normalizeEmail(input.email);
    if (input.email && !data.emailNormalized)
      throw invalid('Check the email address', { fields: { email: 'Enter a valid email address' } });
  }
  if (input.phone !== undefined)
    data.phoneNormalized = normalizePhone(input.phone, (await settingsOf(tx)).defaultCountry);
  return data as { emailNormalized?: string | null; phoneNormalized?: string | null };
}

export async function createContact(ctx: Ctx, input: z.output<typeof c.contactInput>): Promise<c.Contact> {
  requirePermission(ctx.actor, 'records.write');
  const id = await ctx.db.$transaction(async (tx) => {
    const { customFields, ...fields } = input;
    await assertParent(tx, ctx, { organizationId: input.organizationId }, { optional: true });
    const contact = await tx.contact.create({ data: { ...fields, ...(await contactIdentity(tx, input)) } });
    await saveCustomValues(tx, 'CONTACT', { contactId: contact.id }, customFields, true);
    await addActivity(tx, ctx, { type: 'contact.created', summary: 'added this contact', contactId: contact.id });
    await addAudit(tx, ctx, 'contact.created', contact.id);
    return contact.id;
  });
  return getContact(ctx, id);
}

export async function updateContact(ctx: Ctx, id: string, input: z.output<typeof c.contactPatch>): Promise<c.Contact> {
  requirePermission(ctx.actor, 'records.write');
  await ctx.db.$transaction(async (tx) => {
    const { customFields, ...fields } = input;
    await assertParent(tx, ctx, { contactId: id });
    await assertParent(tx, ctx, { organizationId: input.organizationId }, { optional: true });
    const before = await tx.contact.findUniqueOrThrow({ where: { id } });
    const after = await tx.contact.update({
      where: { id },
      data: { ...fields, ...(await contactIdentity(tx, input)) },
    });
    await saveCustomValues(tx, 'CONTACT', { contactId: id }, customFields, false);
    await addActivity(tx, ctx, { type: 'contact.updated', summary: 'updated the details', contactId: id });
    const logged = difference(before, after, input);
    if (logged) await addAudit(tx, ctx, 'contact.updated', id, logged);
  });
  return getContact(ctx, id);
}

export async function archiveContact(ctx: Ctx, id: string, archived: boolean): Promise<void> {
  requirePermission(ctx.actor, 'records.archive');
  await ctx.db.$transaction(async (tx) => {
    await assertParent(tx, ctx, { contactId: id });
    await tx.contact.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
    await addAudit(tx, ctx, archived ? 'contact.archived' : 'contact.restored', id);
  });
}

export async function deleteContact(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx.actor, 'records.delete');
  const files = await ctx.db.$transaction(async (tx) => {
    await assertParent(tx, ctx, { contactId: id });
    const attachments = await tx.attachment.findMany({ where: { contactId: id }, select: { storageKey: true } });
    await tx.contact.delete({ where: { id } });
    await addAudit(tx, ctx, 'contact.deleted', id);
    return attachments.map((a) => a.storageKey);
  });
  await ctx.files.remove(files);
}

// ───────────── Organizations ─────────────

const organizationInclude = (ctx: Ctx) =>
  ({
    _count: {
      select: {
        contacts: { where: { AND: [{ archivedAt: null }, contactScope(ctx)] } },
        leads: { where: linkedWhere(ctx) },
        deals: { where: linkedWhere(ctx) },
      },
    },
  }) satisfies Prisma.OrganizationInclude;
type OrganizationRow = Prisma.OrganizationGetPayload<{ include: ReturnType<typeof organizationInclude> }>;
const organizationOut = (o: OrganizationRow): c.OrganizationListItem => ({
  id: o.id,
  name: o.name,
  website: o.website,
  industry: o.industry,
  location: o.location,
  companySize: o.companySize,
  contactCount: o._count.contacts,
  leadCount: o._count.leads,
  dealCount: o._count.deals,
  archivedAt: isoOrNull(o.archivedAt),
  createdAt: iso(o.createdAt),
  updatedAt: iso(o.updatedAt),
});

export async function listOrganizations(
  ctx: Ctx,
  q: z.output<typeof c.organizationListQuery>,
): Promise<c.Paged<c.OrganizationListItem>> {
  const s = q.search?.trim();
  const where: Prisma.OrganizationWhereInput = {
    AND: [
      { archivedAt: q.archived ? { not: null } : null },
      organizationFilter(q.filter),
      s ? { OR: [{ name: like(s) }, { industry: like(s) }, { location: like(s) }] } : {},
    ],
  };
  const [rows, total] = await Promise.all([
    ctx.db.organization.findMany({
      where,
      include: organizationInclude(ctx),
      orderBy: orderBy(q.sort),
      ...pageArgs(q),
    }),
    ctx.db.organization.count({ where }),
  ]);
  return { data: rows.map(organizationOut), page: q.page, pageSize: q.pageSize, total };
}

export async function getOrganization(ctx: Ctx, id: string): Promise<c.Organization> {
  const o = await ctx.db.organization.findUnique({
    where: { id },
    include: {
      ...organizationInclude(ctx),
      ...customInclude,
      contacts: {
        where: { AND: [{ archivedAt: null }, contactScope(ctx)] },
        include: contactInclude(ctx),
        orderBy: { fullName: 'asc' },
        take: 100,
      },
      leads: { where: linkedWhere(ctx), include: leadListInclude(ctx), ...RECENT },
      deals: { where: linkedWhere(ctx), include: dealListInclude(ctx), ...RECENT },
    },
  });
  if (!o) throw notFound('Organization');
  return {
    ...organizationOut(o),
    address: o.address,
    description: o.description,
    contacts: o.contacts.map(contactOut),
    leads: o.leads.map(leadOut),
    deals: o.deals.map(dealOut),
    customFields: customOut(o.customValues),
  };
}

export async function saveOrganization(
  ctx: Ctx,
  id: string | null,
  input: z.output<typeof c.organizationPatch>,
): Promise<c.Organization> {
  requirePermission(ctx.actor, 'records.write');
  const saved = await ctx.db.$transaction(async (tx) => {
    const { customFields, ...fields } = input;
    if (id) await assertParent(tx, ctx, { organizationId: id });
    const before = id ? await tx.organization.findUniqueOrThrow({ where: { id } }) : {};
    const row = id
      ? await tx.organization.update({ where: { id }, data: fields })
      : await tx.organization.create({ data: { ...fields, name: fields.name ?? '' } });
    await saveCustomValues(tx, 'ORGANIZATION', { organizationId: row.id }, customFields, !id);
    await addActivity(tx, ctx, {
      type: id ? 'organization.updated' : 'organization.created',
      summary: id ? 'updated the details' : 'added this organization',
      organizationId: row.id,
    });
    const logged = difference(before, row, input);
    if (logged) await addAudit(tx, ctx, id ? 'organization.updated' : 'organization.created', row.id, logged);
    return row.id;
  });
  return getOrganization(ctx, saved);
}

export async function archiveOrganization(ctx: Ctx, id: string, archived: boolean): Promise<void> {
  requirePermission(ctx.actor, 'records.archive');
  await ctx.db.$transaction(async (tx) => {
    await assertParent(tx, ctx, { organizationId: id });
    await tx.organization.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
    await addAudit(tx, ctx, archived ? 'organization.archived' : 'organization.restored', id);
  });
}

export async function deleteOrganization(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx.actor, 'records.delete');
  const files = await ctx.db.$transaction(async (tx) => {
    await assertParent(tx, ctx, { organizationId: id });
    const attachments = await tx.attachment.findMany({ where: { organizationId: id }, select: { storageKey: true } });
    await tx.organization.delete({ where: { id } });
    await addAudit(tx, ctx, 'organization.deleted', id);
    return attachments.map((a) => a.storageKey);
  });
  await ctx.files.remove(files);
}
