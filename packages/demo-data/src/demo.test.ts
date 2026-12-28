import { expect, it } from 'vitest';
import { LEAD_STAGES, demoLeads } from './index';

it('is repeatable, unique, and covers every stage', () => {
  const now = new Date('2026-06-15T12:00:00Z');
  const leads = demoLeads(now);
  expect(demoLeads(now)).toEqual(leads);
  expect(leads.length).toBeGreaterThanOrEqual(50);
  expect(new Set(leads.map((l) => l.fullName)).size).toBe(leads.length);
  expect(new Set(leads.map((l) => l.phone)).size).toBe(leads.length);
  expect(new Set(leads.map((l) => l.stage)).size).toBe(LEAD_STAGES.length);
  for (const lead of leads) {
    expect(lead.journey.every((j) => j.at <= now)).toBe(true);
    if (lead.stage === 'won') expect(lead.value).not.toBeNull();
    if (lead.stage === 'lost') expect(lead.lostReason).not.toBeNull();
  }
});
