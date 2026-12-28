import type { Prisma, Tx } from '@pentacrm/database';
import { can, invalid, notFound } from '@pentacrm/domain';
import { ownScope, type Ctx } from './context';

/** A contact with no leads or deals is open to everyone; otherwise one of them must be visible to the actor. */
export const contactScope = (ctx: Ctx): Prisma.ContactWhereInput =>
  can(ctx.actor, 'records.read_all')
    ? {}
    : {
        OR: [
          { leads: { some: ownScope(ctx) } },
          { deals: { some: ownScope(ctx) } },
          { AND: [{ leads: { none: {} } }, { deals: { none: {} } }] },
        ],
      };

export interface Parent {
  leadId?: string | null;
  dealId?: string | null;
  contactId?: string | null;
  organizationId?: string | null;
}

/**
 * Checks that the actor may see the record something belongs to. A hidden record gives the same
 * "not found" as a missing one, so IDs cannot be probed.
 */
export async function assertParent(tx: Tx, ctx: Ctx, parent: Parent, options: { optional?: boolean } = {}) {
  const given = Object.entries(parent).filter(([, id]) => id);
  if (given.length === 0 && !options.optional) throw invalid('Choose the record this belongs to');
  if (
    parent.leadId &&
    !(await tx.lead.findFirst({ where: { id: parent.leadId, ...ownScope(ctx) }, select: { id: true } }))
  )
    throw notFound('Lead');
  if (
    parent.dealId &&
    !(await tx.deal.findFirst({ where: { id: parent.dealId, ...ownScope(ctx) }, select: { id: true } }))
  )
    throw notFound('Deal');
  if (
    parent.contactId &&
    !(await tx.contact.findFirst({
      where: { AND: [{ id: parent.contactId }, contactScope(ctx)] },
      select: { id: true },
    }))
  )
    throw notFound('Contact');
  // Organizations hold company details, not personal data, and are open to everyone signed in.
  if (
    parent.organizationId &&
    !(await tx.organization.findFirst({ where: { id: parent.organizationId }, select: { id: true } }))
  )
    throw notFound('Organization');
}
