/** Whether the AI works, what it may do and what it cost. */
import { AI_FEATURES, type AiAlert, type AiFeature, type AiSettings, type AiStatus } from '@pentacrm/contracts';
import type * as c from '@pentacrm/contracts';
import { can, requirePermission } from '@pentacrm/domain';
import type { z } from 'zod';
import { addAudit, settingsOf, type Ctx } from '../context';
import { NEAR_LIMIT, monthOf } from './claude';
import { alertFor, isAccountProblem } from './problems';

function alertOf(ctx: Ctx, { settings, state }: Awaited<ReturnType<typeof monthOf>>): AiAlert | null {
  const isAdmin = can(ctx.actor, 'settings.manage');
  if (settings.aiProblem && isAccountProblem(settings.aiProblem)) return alertFor(settings.aiProblem, isAdmin);
  if (state === 'REACHED') return alertFor('LIMIT', isAdmin);
  // Nobody else can do anything about it, and nothing has stopped yet.
  return state === 'NEAR' && isAdmin ? { level: 'warning', ...NEAR_LIMIT } : null;
}

/** For the shell: whether to show AI buttons, and a problem people should know about before they press one. */
export async function getAiStatus(ctx: Ctx): Promise<AiStatus> {
  if (!ctx.claude || !can(ctx.actor, 'ai.use')) return { isOn: false, alert: null };
  const month = await monthOf(ctx);
  if (!month.settings.aiEnabled) return { isOn: false, alert: null };
  return { isOn: true, alert: alertOf(ctx, month) };
}

export async function getAiSettings(ctx: Ctx): Promise<AiSettings> {
  requirePermission(ctx.actor, 'settings.manage');
  const month = await monthOf(ctx);
  const { settings, from, spent } = month;
  const where = { createdAt: { gte: from } };
  const sums = { where, _count: true, _sum: { cost: true } } as const;
  const [features, people] = await Promise.all([
    ctx.db.aiUsage.groupBy({ by: ['feature'], ...sums }),
    ctx.db.aiUsage.groupBy({ by: ['userId'], ...sums }),
  ]);
  const users = await ctx.db.user.findMany({
    where: { id: { in: people.flatMap((p) => p.userId ?? []) } },
    select: { id: true, name: true },
  });
  const nameOf = (id: string | null) => users.find((u) => u.id === id)?.name ?? 'Automatic';
  const row = (name: string, g: { _count: number; _sum: { cost: { toNumber: () => number } | null } }) => ({
    name,
    requests: g._count,
    cost: g._sum.cost?.toNumber() ?? 0,
  });
  const byCost = (a: { cost: number }, b: { cost: number }) => b.cost - a.cost;
  return {
    isEnabled: settings.aiEnabled,
    readsMessages: settings.aiReadsMessages,
    monthlyLimit: settings.aiMonthlyLimit.toNumber(),
    sortsNewLeads: settings.aiSortsNewLeads,
    hasKey: !!ctx.claude,
    alert: ctx.claude ? alertOf(ctx, month) : alertFor('NOT_SET_UP', true, 'warning'),
    spent,
    byFeature: features.map((f) => row(AI_FEATURES[f.feature as AiFeature] ?? f.feature, f)).sort(byCost),
    byPerson: people.map((p) => row(nameOf(p.userId), p)).sort(byCost),
  };
}

export async function updateAiSettings(ctx: Ctx, input: z.output<typeof c.aiSettingsPatch>): Promise<AiSettings> {
  requirePermission(ctx.actor, 'settings.manage');
  await ctx.db.$transaction(async (tx) => {
    const { id } = await settingsOf(tx);
    await tx.workspace.update({
      where: { id },
      data: {
        aiEnabled: input.isEnabled,
        aiReadsMessages: input.readsMessages,
        aiMonthlyLimit: input.monthlyLimit,
        aiSortsNewLeads: input.sortsNewLeads,
      },
    });
    await addAudit(tx, ctx, 'settings.ai_updated', id, input);
  });
  return getAiSettings(ctx);
}
