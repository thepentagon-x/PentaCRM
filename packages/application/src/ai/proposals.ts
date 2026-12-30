/** Changes the AI prepared. The sealed text goes to the browser and does nothing until the same person sends it back. */
import type * as c from '@pentacrm/contracts';
import { DomainError, conflict, requirePermission } from '@pentacrm/domain';
import type { z } from 'zod';
import { requireUser, type Ctx } from '../context';
import { moveDeal, updateDeal } from '../deals';
import { moveLead, updateLead } from '../leads';
import { createNote } from '../records';
import { createTask } from '../tasks';

export type Change =
  | { kind: 'task'; input: z.output<typeof c.createTaskInput> }
  | { kind: 'note'; input: z.output<typeof c.noteInput> }
  | { kind: 'lead'; id: string; input: z.output<typeof c.updateLeadInput> }
  | { kind: 'deal'; id: string; input: z.output<typeof c.updateDealInput> }
  | { kind: 'move'; type: 'lead' | 'deal'; id: string; input: z.output<typeof c.moveInput> };
interface Sealed {
  id: string;
  expiresAt: number;
  change: Change;
}

const VALID_MS = 10 * 60_000;
const contextOf = (ctx: Ctx) => `ai-proposal:${requireUser(ctx)}`;
/** Written on the timeline and in the audit log beside the name of the person who confirmed. */
export const VIA = 'AI';

export const seal = (ctx: Ctx, change: Change): string =>
  ctx.secrets.seal(
    { id: crypto.randomUUID(), expiresAt: Date.now() + VALID_MS, change } satisfies Sealed,
    contextOf(ctx),
  );

/** Runs the normal service, which checks the permission again and refuses a record that changed in the meantime. */
export async function confirmProposal(ctx: Ctx, token: string): Promise<z.input<typeof c.confirmResult>> {
  requirePermission(ctx.actor, 'ai.use');
  let sealed: Sealed;
  try {
    sealed = ctx.secrets.open<Sealed>(token, contextOf(ctx));
  } catch {
    throw conflict('This proposal is not valid. Ask the assistant again.');
  }
  if (sealed.expiresAt < Date.now()) throw conflict('This proposal is older than 10 minutes. Ask the assistant again.');
  const key = `ai:proposal:${sealed.id}`;
  const uses = await ctx.cache?.incr(key).catch(() => undefined);
  // Without the counter a second click could do it twice, so nothing is done.
  if (!ctx.cache || uses === undefined)
    throw new DomainError('UPSTREAM', 'This cannot be confirmed at the moment. Try again in a minute.');
  if (uses > 1) throw conflict('This change was already confirmed');
  await ctx.cache.set(key, '1', 'EX', VALID_MS / 1000);
  try {
    return await run({ ...ctx, actor: { ...ctx.actor, via: VIA } }, sealed.change);
  } catch (error) {
    // Refused with a reason, so nothing was saved and it may be tried again.
    if (error instanceof DomainError) await ctx.cache.set(key, '0', 'EX', VALID_MS / 1000).catch(() => undefined);
    throw error;
  }
}

async function run(ctx: Ctx, change: Change): Promise<z.input<typeof c.confirmResult>> {
  switch (change.kind) {
    case 'task':
      return { message: 'Task added', record: { type: 'task', id: (await createTask(ctx, change.input)).id } };
    case 'note': {
      await createNote(ctx, change.input);
      const { leadId, dealId } = change.input;
      return {
        message: 'Note added',
        record: leadId ? { type: 'lead', id: leadId } : dealId ? { type: 'deal', id: dealId } : null,
      };
    }
    case 'lead':
      await updateLead(ctx, change.id, change.input);
      return { message: 'Lead changed', record: { type: 'lead', id: change.id } };
    case 'deal':
      await updateDeal(ctx, change.id, change.input);
      return { message: 'Deal changed', record: { type: 'deal', id: change.id } };
    case 'move':
      await (change.type === 'lead' ? moveLead : moveDeal)(ctx, change.id, change.input);
      return {
        message: change.type === 'lead' ? 'Lead moved' : 'Deal moved',
        record: { type: change.type, id: change.id },
      };
  }
}
