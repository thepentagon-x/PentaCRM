import { describe, expect, it } from 'vitest';
import * as d from './index';

describe('Google identifier formatting', () => {
  it.each([
    ['cloudy.sanfrancisco+shopping@gmail.com', 'cloudysanfrancisco@gmail.com'],
    ['user.name+NYC@Example.com', 'user.name+nyc@example.com'],
    [' A.B @ GoogleMail.com ', 'ab@googlemail.com'],
  ])('%s', (raw, expected) => expect(d.formatEmailForGoogle(raw)).toBe(expected));

  it("matches the hashes in Google's guide", () => {
    expect(d.hashedEmail('john.smith@EXAMPLE.COM')?.toUpperCase()).toBe(
      '8E621E3D0368631D263D07A351FA8D34FBA0D17C15FBCDEC11A5F58008D022A0',
    );
    expect(d.hashedPhone(d.normalizePhone('+1 (800) 555-0199', 'US'))?.toUpperCase()).toBe(
      '78724165620B8A76386CAB242569EBC85DD2346F3F5AE88DC13BB57E31020B90',
    );
  });
  it('refuses values that could never match', () => {
    expect(d.hashedPhone('8005550199')).toBeNull();
    expect(d.hashedEmail('nope')).toBeNull();
    expect(d.formatEmailForGoogle('+tag@gmail.com')).toBeNull();
  });
});

describe('identity', () => {
  it('normalizes phones by default country', () => {
    expect(d.normalizePhone('050 123 4567', 'AE')).toBe('+971501234567');
    expect(d.normalizePhone('12', 'US')).toBeNull();
  });
  it('does not merge Gmail aliases when matching people', () => {
    expect(d.normalizeEmail(' A.b+c@Gmail.com')).toBe('a.b+c@gmail.com');
  });
  it('never matches on two blanks', () => {
    expect(
      d.duplicateReasons(
        { emailNormalized: null, phoneNormalized: null },
        { emailNormalized: null, phoneNormalized: null },
      ),
    ).toEqual([]);
    expect(
      d.duplicateReasons(
        { emailNormalized: 'a@b.co', phoneNormalized: '+1' },
        { emailNormalized: 'a@b.co', phoneNormalized: '+1' },
      ),
    ).toEqual(['email', 'phone']);
  });
});

const stage = (over: Partial<d.StageRule>): d.StageRule => ({
  id: 's',
  name: 'S',
  category: 'OPEN',
  metricKey: null,
  isActive: true,
  requiredFields: [],
  ...over,
});
const none: d.MilestoneDates = { contactedAt: null, qualifiedAt: null, meetingAt: null, wonAt: null, lostAt: null };

describe('stage changes', () => {
  const now = new Date('2026-01-02T03:04:05Z');
  it('raises a milestone once, even after moving back', () => {
    const first = d.enterStage(stage({ category: 'QUALIFIED' }), none, now);
    expect(first).toEqual({ dates: { qualifiedAt: now }, milestones: ['QUALIFIED'] });
    const again = d.enterStage(stage({ category: 'QUALIFIED' }), { ...none, ...first.dates }, new Date());
    expect(again).toEqual({ dates: {}, milestones: [] });
  });
  it('raises Won after Qualified, and does not invent Qualified', () => {
    expect(d.enterStage(stage({ category: 'WON' }), { ...none, qualifiedAt: now }, now).milestones).toEqual([
      'CLOSED_WON',
    ]);
    expect(d.enterStage(stage({ category: 'WON' }), none, now).dates.qualifiedAt).toBeUndefined();
  });
  it('enforces transitions, disabled stages and required fields', () => {
    const from = stage({ id: 'a' });
    const to = stage({ id: 'b', requiredFields: ['lostReason'] });
    expect(() => d.assertStageChange({ lostReason: 'Price' }, from, to, [])).not.toThrow();
    expect(() => d.assertStageChange({ lostReason: ' ' }, from, to, [])).toThrow(/Lost reason/);
    expect(() => d.assertStageChange({ lostReason: 'x' }, from, to, ['c'])).toThrow(/cannot move/);
    expect(() => d.assertStageChange({}, from, stage({ isActive: false }), [])).toThrow(/disabled/);
  });
});

describe('attribution', () => {
  it('never mixes identifiers from different clicks', () => {
    expect(d.pickAdIdentifiers([{ utmSource: 'x' }, { wbraid: 'w' }, { gclid: 'g' }])).toEqual({ wbraid: 'w' });
    expect(d.pickAdIdentifiers([{ utmSource: 'x' }])).toBeNull();
  });
  it('infers platforms conservatively', () => {
    expect(d.inferPlatform({ gclid: 'x' })).toBe('google_ads');
    expect(d.inferPlatform({ utmSource: 'google', utmMedium: 'organic' })).toBeNull();
    expect(d.inferPlatform({ utmSource: 'facebook' })).toBe('meta_ads');
  });
});

describe('conversion status polling', () => {
  const start = new Date('2026-01-01T00:00:00Z');
  const mins = (n: number) => new Date(start.getTime() + n * 60_000);
  it('waits 30 minutes, backs off to an hour, stops at 24 hours', () => {
    expect(d.nextStatusCheck(start, 0, start)).toEqual(mins(30));
    expect(d.nextStatusCheck(start, 1, mins(30))).toEqual(mins(69));
    expect(d.nextStatusCheck(start, 9, mins(100))).toEqual(mins(160));
    expect(d.nextStatusCheck(start, 25, mins(1400))).toBeNull();
  });
});

describe('conditions', () => {
  const lead = {
    source: 'Website',
    dealValue: 5000,
    tags: ['VIP', 'Dubai'],
    email: null,
    followUpAt: new Date('2026-03-01'),
  };
  const one = (field: string, operator: d.ConditionOperator, value?: string | number) =>
    d.matches({ match: 'all', conditions: [{ field, operator, value }] }, lead);
  it('evaluates every operator', () => {
    expect(one('source', 'equals', 'website')).toBe(true);
    expect(one('source', 'not_equals', 'Phone')).toBe(true);
    expect(one('tags', 'contains', 'vip')).toBe(true);
    expect(one('dealValue', 'greater_than', '4999')).toBe(true);
    expect(one('followUpAt', 'less_than', '2026-03-02')).toBe(true);
    expect(one('email', 'is_empty')).toBe(true);
    expect(one('source', 'is_not_empty')).toBe(true);
    expect(one('email', 'greater_than', 0)).toBe(false);
  });
  it('nests AND and OR, and ignores prototype names', () => {
    const group: d.ConditionGroup = {
      match: 'all',
      conditions: [
        { field: 'source', operator: 'equals', value: 'Website' },
        {
          match: 'any',
          conditions: [
            { field: 'dealValue', operator: 'less_than', value: 1 },
            { field: 'tags', operator: 'equals', value: 'Dubai' },
          ],
        },
      ],
    };
    expect(d.matches(group, lead)).toBe(true);
    expect(one('constructor', 'is_empty')).toBe(true);
  });
});

describe('permissions', () => {
  const sales: d.Actor = { userId: 'u1', name: 'S', permissions: new Set(['records.write']) };
  it('limits sales users to their own records', () => {
    expect(d.canSeeOwned(sales, 'u1')).toBe(true);
    expect(d.canSeeOwned(sales, 'u2')).toBe(false);
    expect(d.canSeeOwned(sales, null)).toBe(false);
    expect(() => d.requirePermission(sales, 'users.manage')).toThrow(/permission/);
  });
});

describe('when and whether a conversion is sent', () => {
  const now = new Date('2026-03-08T04:20:00Z');
  it('follows the schedule in the workspace time zone', () => {
    expect(d.nextUpload('immediately', now, 'UTC')).toEqual(now);
    expect(d.nextUpload('hourly', now, 'UTC')).toEqual(new Date('2026-03-08T05:00:00Z'));
    // Still 7 March in New York. The clocks change on the 8th.
    expect(d.nextUpload('daily', now, 'America/New_York')).toEqual(new Date('2026-03-08T05:00:00Z'));
  });
  it('waits longer after each attempt, up to six hours', () => {
    expect([1, 2, 3, 20].map((n) => d.retryDelay(n, 5) / 60_000)).toEqual([5, 10, 20, 360]);
  });
  it('never sends after a refusal, and by default needs a recorded yes', () => {
    expect(d.consentProblem('pass_on', 'DENIED')).toBeTruthy();
    expect(d.consentProblem('require', 'UNSPECIFIED')).toBeTruthy();
    expect(d.consentProblem('pass_on', 'UNSPECIFIED')).toBeNull();
    expect(d.consentProblem('require', 'GRANTED')).toBeNull();
  });
});
