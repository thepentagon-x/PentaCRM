/** Messages and calls report their progress in any order, and sometimes twice. */
type MessageStatus = 'QUEUED' | 'SENT' | 'DELIVERED' | 'READ' | 'RECEIVED' | 'FAILED';
const PROGRESS: MessageStatus[] = ['QUEUED', 'SENT', 'DELIVERED', 'READ'];

/** A late "sent" must not hide that a message was read. A failure counts only until it was delivered. */
export function nextMessageStatus(current: MessageStatus, reported: MessageStatus): MessageStatus {
  if (current === 'RECEIVED' || current === 'FAILED') return current;
  if (reported === 'FAILED') return current === 'QUEUED' || current === 'SENT' ? 'FAILED' : current;
  return PROGRESS.indexOf(reported) > PROGRESS.indexOf(current) ? reported : current;
}

const REPLY_WINDOW = 24 * 3_600_000;
/** WhatsApp accepts free text only within a day of the person's own last message. Before and after: templates. */
export const mayWriteFreely = (lastReceivedAt: Date | null, now = new Date()) =>
  lastReceivedAt !== null && now.getTime() - lastReceivedAt.getTime() < REPLY_WINDOW;

type CallStatus = 'RINGING' | 'IN_PROGRESS' | 'COMPLETED' | 'NO_ANSWER' | 'BUSY' | 'FAILED';
const hasEnded = (s: CallStatus) => s !== 'RINGING' && s !== 'IN_PROGRESS';

/**
 * A call made from the CRM has two sides. What happens on the customer's side is the result. The colleague's
 * side is indirect: it ends too when the customer does not answer, which must not read as a completed call.
 */
export function nextCallStatus(current: CallStatus, reported: CallStatus, isIndirect: boolean): CallStatus {
  if (!isIndirect) return hasEnded(current) && !hasEnded(reported) ? current : reported;
  if (hasEnded(current)) return current;
  if (reported === 'COMPLETED') return current === 'IN_PROGRESS' ? 'COMPLETED' : 'NO_ANSWER';
  // The colleague picking up does not mean the customer did.
  return hasEnded(reported) ? reported : current;
}
