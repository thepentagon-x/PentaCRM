import { expect, test } from 'vitest';
import { mayWriteFreely, nextCallStatus, nextMessageStatus } from './contact-events';

test('a message status only moves forward', () => {
  expect(nextMessageStatus('QUEUED', 'DELIVERED')).toBe('DELIVERED');
  expect(nextMessageStatus('READ', 'SENT')).toBe('READ');
  expect(nextMessageStatus('SENT', 'FAILED')).toBe('FAILED');
  expect(nextMessageStatus('READ', 'FAILED')).toBe('READ');
  expect(nextMessageStatus('FAILED', 'SENT')).toBe('FAILED');
  expect(nextMessageStatus('RECEIVED', 'READ')).toBe('RECEIVED');
});

test('free text is allowed for a day after the last message received', () => {
  const now = new Date('2026-05-02T10:00:00Z');
  expect(mayWriteFreely(null, now)).toBe(false);
  expect(mayWriteFreely(new Date('2026-05-01T10:00:01Z'), now)).toBe(true);
  expect(mayWriteFreely(new Date('2026-05-01T10:00:00Z'), now)).toBe(false);
});

test('the customer’s side decides how a call ended, in any order', () => {
  // The colleague picked up, the customer did not.
  expect(nextCallStatus('RINGING', 'IN_PROGRESS', true)).toBe('RINGING');
  expect(nextCallStatus('RINGING', 'NO_ANSWER', false)).toBe('NO_ANSWER');
  expect(nextCallStatus('NO_ANSWER', 'COMPLETED', true)).toBe('NO_ANSWER');
  // The colleague's side is reported first.
  expect(nextCallStatus('NO_ANSWER', 'COMPLETED', false)).toBe('COMPLETED');
  expect(nextCallStatus('IN_PROGRESS', 'COMPLETED', true)).toBe('COMPLETED');
  // The colleague did not pick up at all.
  expect(nextCallStatus('RINGING', 'BUSY', true)).toBe('BUSY');
  // A late event.
  expect(nextCallStatus('COMPLETED', 'RINGING', false)).toBe('COMPLETED');
});
