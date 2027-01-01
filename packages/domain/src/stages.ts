import { conflict, invalid } from './errors';

export type StageCategory = 'OPEN' | 'QUALIFIED' | 'NOT_QUALIFIED' | 'WON' | 'LOST';

/** Where nobody works on a record any more. */
export const CLOSED_CATEGORIES = ['NOT_QUALIFIED', 'WON', 'LOST'] as const satisfies StageCategory[];

export interface StageRule {
  id: string;
  name: string;
  category: StageCategory;
  metricKey: string | null;
  isActive: boolean;
  requiredFields: string[];
}

export type Milestone = 'QUALIFIED' | 'NOT_QUALIFIED' | 'CLOSED_WON';

export interface MilestoneDates {
  contactedAt: Date | null;
  qualifiedAt: Date | null;
  notQualifiedAt: Date | null;
  meetingAt: Date | null;
  wonAt: Date | null;
  lostAt: Date | null;
}

/** Lead fields an administrator can require before a stage change. */
export const STAGE_REQUIRABLE_FIELDS = {
  email: 'Email',
  phone: 'Phone',
  company: 'Company',
  dealValue: 'Deal value',
  expectedCloseDate: 'Expected close date',
  followUpAt: 'Follow-up date',
  lostReason: 'Lost reason',
  ownerId: 'Assigned salesperson',
} as const;

const isEmpty = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '');

/** `allowedTargets` is empty when the current stage may move anywhere. */
export function assertStageChange(
  record: Record<string, unknown>,
  from: StageRule,
  to: StageRule,
  allowedTargets: readonly string[],
): void {
  if (!to.isActive) throw conflict(`"${to.name}" is disabled`);
  if (allowedTargets.length > 0 && !allowedTargets.includes(to.id)) {
    throw conflict(`Leads cannot move from "${from.name}" to "${to.name}"`);
  }
  const missing = to.requiredFields.filter((field) => isEmpty(record[field]));
  if (missing.length > 0) {
    const labels = missing.map((f) => STAGE_REQUIRABLE_FIELDS[f as keyof typeof STAGE_REQUIRABLE_FIELDS] ?? f);
    throw invalid(`Fill in ${labels.join(', ')} before moving to "${to.name}"`, { missingFields: missing });
  }
}

/**
 * Dates to record and conversions to raise on entering a stage. A milestone date is set once and
 * kept, so moving backward and returning raises nothing the second time.
 *
 * Reaching Won does not also mark the lead Qualified: a conversion must describe something that
 * happened, and a lead that skipped the Qualified stage never reached it.
 */
export function enterStage(
  to: Pick<StageRule, 'category' | 'metricKey'>,
  dates: MilestoneDates,
  at: Date,
): { dates: Partial<MilestoneDates>; milestones: Milestone[] } {
  const set: Partial<MilestoneDates> = {};
  const milestones: Milestone[] = [];
  if (to.metricKey === 'contacted' && !dates.contactedAt) set.contactedAt = at;
  if (to.metricKey === 'meeting' && !dates.meetingAt) set.meetingAt = at;
  if (to.category === 'QUALIFIED' && !dates.qualifiedAt) {
    set.qualifiedAt = at;
    milestones.push('QUALIFIED');
  }
  if (to.category === 'NOT_QUALIFIED' && !dates.notQualifiedAt) {
    set.notQualifiedAt = at;
    milestones.push('NOT_QUALIFIED');
  }
  if (to.category === 'WON' && !dates.wonAt) {
    set.wonAt = at;
    milestones.push('CLOSED_WON');
  }
  if (to.category === 'LOST' && !dates.lostAt) set.lostAt = at;
  return { dates: set, milestones };
}
