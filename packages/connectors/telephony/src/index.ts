import {
  ProviderError,
  defineConnector,
  hmac,
  isSameSecret,
  type CallStatus,
  type CallUpdate,
  type IncomingEvent,
  type IncomingRequest,
  type OutgoingCall,
  type Session,
} from '@pentacrm/connector-sdk';
import { z } from 'zod';

const config = z.strictObject({
  accountSid: z
    .string()
    .trim()
    .regex(/^AC[0-9a-f]{32}$/i, 'It starts with AC and has 34 characters'),
  phoneNumber: z
    .string()
    .trim()
    .regex(/^\+[1-9]\d{6,14}$/, 'Enter it with the country code, such as +12025550123'),
  recordCalls: z.boolean().default(false),
  ignoreUnknown: z.boolean().default(false),
});
type S = Session<z.infer<typeof config>>;

const HOST = 'https://api.twilio.com';
const base = (s: S) => `${HOST}/2010-04-01/Accounts/${s.config.accountSid}`;
const headers = (s: S) => ({
  authorization: `Basic ${Buffer.from(`${s.config.accountSid}:${s.secrets.authToken ?? ''}`).toString('base64')}`,
});

// ───────────── Events ─────────────
const STATUS: Record<string, CallStatus | undefined> = {
  queued: 'RINGING',
  initiated: 'RINGING',
  ringing: 'RINGING',
  'in-progress': 'IN_PROGRESS',
  completed: 'COMPLETED',
  busy: 'BUSY',
  'no-answer': 'NO_ANSWER',
  canceled: 'NO_ANSWER',
  failed: 'FAILED',
};
const RECORDING = /^RE[0-9a-f]{32}$/i;
/** The few values that are kept, from a webhook or from the list of calls. */
const stored = z.object({
  sid: z.string().min(1).max(64),
  parentSid: z.string().max(64).nullable(),
  reference: z.string().max(64).nullable(),
  direction: z.string().nullable(),
  from: z.string().max(200).nullable(),
  to: z.string().max(200).nullable(),
  status: z.string().nullable(),
  durationSec: z.number().nullable(),
  startedAt: z.string().nullable(),
  recordingId: z.string().regex(RECORDING).nullable(),
});
type Stored = z.infer<typeof stored>;

const time = (value: string | null | undefined) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};
/** Twilio also writes "client:anna" and "anonymous" here. */
const phone = (value: string | null) => (value && /^\+\d{5,15}$/.test(value) ? value : null);

export function read(payload: unknown): CallUpdate {
  const call = stored.parse(payload);
  return {
    // Both sides of a call share the ID of the first.
    id: call.parentSid ?? call.sid,
    reference: call.reference,
    direction: call.direction === 'inbound' ? 'INBOUND' : 'OUTBOUND',
    from: phone(call.from),
    to: phone(call.to),
    status: (call.status && STATUS[call.status]) || null,
    // Calls made from the CRM ring the colleague first. The customer is the second side.
    isIndirect: !call.parentSid && call.direction === 'outbound-api',
    durationSec: call.durationSec,
    startedAt: time(call.startedAt),
    recordingId: call.recordingId,
  };
}

/** The same call and state has the same ID, however we hear of it. */
const event = (call: Stored, isTest = false): IncomingEvent => ({
  externalId: call.status ? `${call.sid}:${call.status}` : `recording:${call.recordingId}`,
  isTest,
  payload: call,
});

/** Twilio signs the address followed by every form value, sorted by name. */
export function signatureOf(authToken: string, url: string, form: URLSearchParams): string {
  const values = [...new Set(form.keys())].sort().map((k) => k + [...new Set(form.getAll(k))].sort().join(''));
  return hmac('sha1', authToken, url + values.join('')).digest('base64');
}
function receive(s: S, request: IncomingRequest): IncomingEvent[] {
  const form = new URLSearchParams(request.body.toString('utf8'));
  const { authToken } = s.secrets;
  if (
    !authToken ||
    !isSameSecret(request.headers['x-twilio-signature'] ?? '', signatureOf(authToken, request.url, form))
  )
    throw new ProviderError('auth', 'The signature does not match');
  if (form.get('AccountSid') !== s.config.accountSid) throw new ProviderError('auth', 'This is another account');
  const sid = form.get('CallSid');
  if (!sid) return [];
  const recordingId = form.get('RecordingSid');
  // The recording is announced on its own, and says "completed" about itself.
  const isRecording = form.has('RecordingStatus');
  if (isRecording && form.get('RecordingStatus') !== 'completed') return [];
  const status = isRecording ? null : form.get('CallStatus');
  if (!isRecording && !(status && STATUS[status])) return [];
  const seconds = Number(form.get('CallDuration') ?? 0) || 0;
  const at = time(form.get('Timestamp'));
  const parsed = stored.safeParse({
    sid,
    parentSid: form.get('ParentCallSid'),
    reference: new URL(request.url).searchParams.get('ref'),
    direction: form.get('Direction'),
    from: form.get('From'),
    to: form.get('To'),
    status,
    durationSec: form.has('CallDuration') ? seconds : null,
    startedAt: at ? new Date(at.getTime() - seconds * 1000).toISOString() : null,
    recordingId: recordingId && RECORDING.test(recordingId) ? recordingId : null,
  });
  if (!parsed.success) throw new ProviderError('rejected', 'The event has an unknown shape');
  return [event(parsed.data)];
}

// ───────────── Calling ─────────────
const xml = (value: string) => value.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Rings the colleague. When they answer, Twilio follows these instructions and rings the customer. */
async function start(s: S, call: OutgoingCall): Promise<{ id: string; status: CallStatus }> {
  const callback = `${call.webhookUrl}?ref=${encodeURIComponent(call.reference)}`;
  const record = s.config.recordCalls
    ? ` record="record-from-answer-dual" recordingStatusCallback="${xml(callback)}"`
    : '';
  const twiml =
    `<Response><Dial callerId="${xml(s.config.phoneNumber)}"${record}>` +
    `<Number statusCallback="${xml(callback)}" statusCallbackEvent="ringing answered completed">` +
    `${xml(call.customerNumber)}</Number></Dial></Response>`;
  try {
    const { sid } = await s.http(`${base(s)}/Calls.json`, {
      method: 'POST',
      headers: headers(s),
      schema: z.object({ sid: z.string() }),
      form: { To: call.agentNumber, From: s.config.phoneNumber, Twiml: twiml, StatusCallback: callback },
    });
    return { id: sid, status: 'RINGING' };
  } catch (error) {
    if (!(error instanceof ProviderError)) throw error;
    const code = z.object({ code: z.number() }).safeParse(error.details.body).data?.code;
    const text = code && CALL_ERRORS[code];
    throw text ? new ProviderError(error.kind, text, error.details) : error;
  }
}
const CALL_ERRORS: Record<number, string> = {
  21210: 'Twilio has not verified the phone number in the settings',
  21211: 'Your own phone number is not valid. Change it in your profile.',
  21212: 'The phone number in the settings is not valid',
  21215: 'Twilio is not allowed to call this country. Turn it on in the Twilio console.',
  21216: 'Twilio does not call this number',
  21219: 'A Twilio trial account can only call verified numbers',
};

const callPage = z.object({
  calls: z.array(
    z.object({
      sid: z.string(),
      parent_call_sid: z.string().nullable(),
      direction: z.string().nullable(),
      from: z.string().nullable(),
      to: z.string().nullable(),
      status: z.string(),
      duration: z.string().nullable(),
      start_time: z.string().nullable(),
    }),
  ),
  next_page_uri: z.string().nullable().optional(),
});
const position = z.object({ since: z.string(), startedAt: z.string().optional(), next: z.string().optional() });
const day = (date: Date) => date.toISOString().slice(0, 10);
const ENDED = new Set(['completed', 'busy', 'no-answer', 'canceled', 'failed']);
/** Twilio can only be asked for whole days, so each sync reads the last day again. The CRM ignores what it has. */
async function fetchCalls(s: S, cursor: string | null) {
  const now = new Date();
  const at = cursor ? position.parse(JSON.parse(cursor)) : { since: day(now) };
  const startedAt = at.startedAt ?? day(new Date(now.getTime() - 86_400_000));
  const url = new URL(at.next ?? `${base(s)}/Calls.json?PageSize=200&StartTime%3E=${at.since}`, HOST);
  // The address of the next page comes from the answer. The password must not follow it elsewhere.
  if (url.origin !== HOST) throw new ProviderError('rejected', 'Twilio sent an answer we do not understand');
  const page = await s.http(url.href, { headers: headers(s), schema: callPage });
  const next = page.next_page_uri || undefined;
  return {
    events: page.calls
      .filter((c) => ENDED.has(c.status))
      .map((c) =>
        event({
          sid: c.sid,
          parentSid: c.parent_call_sid || null,
          reference: null,
          direction: c.direction,
          from: c.from,
          to: c.to,
          status: c.status,
          durationSec: Number(c.duration ?? 0) || 0,
          startedAt: time(c.start_time)?.toISOString() ?? null,
          recordingId: null,
        }),
      ),
    cursor: JSON.stringify(next ? { since: at.since, startedAt, next } : { since: startedAt }),
    hasMore: !!next,
  };
}

const sample = () =>
  event(
    {
      sid: `sample-${crypto.randomUUID()}`,
      parentSid: null,
      reference: null,
      direction: 'inbound',
      from: '+12025550124',
      to: '+12025550100',
      status: 'no-answer',
      durationSec: 0,
      startedAt: new Date().toISOString(),
      recordingId: null,
    },
    true,
  );
const noRecording = () => Promise.reject(new ProviderError('rejected', 'This recording does not exist'));

export const telephony = defineConnector({
  key: 'telephony',
  version: '1.0.0',
  name: 'Phone calls with Twilio',
  description: 'Starts calls from a lead and logs incoming and outgoing calls.',
  category: 'telephony',
  scope: 'workspace',
  capabilities: ['webhooks', 'calls', 'sync'],
  configFields: [
    {
      key: 'accountSid',
      label: 'Account SID',
      type: 'text',
      required: true,
      help: 'On the first page of the Twilio console.',
    },
    { key: 'authToken', label: 'Auth token', type: 'secret', required: true, help: 'Next to the account SID.' },
    {
      key: 'phoneNumber',
      label: 'Twilio phone number',
      type: 'text',
      required: true,
      help: 'Customers see this number. For incoming calls, enter the webhook address in Twilio as “Call status changes” of this number.',
    },
    {
      key: 'ignoreUnknown',
      label: 'Do not add unknown callers as leads',
      type: 'boolean',
      required: false,
    },
    {
      key: 'recordCalls',
      label: 'Record calls made from the CRM',
      type: 'boolean',
      required: false,
      help: 'In many places everyone on the call has to agree first. Nobody is told automatically.',
    },
  ],
  config,
  live: {
    async check(s) {
      const account = await s.http(`${base(s)}.json`, {
        headers: headers(s),
        schema: z.object({ friendly_name: z.string(), status: z.string() }),
      });
      if (account.status !== 'active') throw new ProviderError('rejected', 'This Twilio account is not active');
      return { account: `${account.friendly_name}, ${s.config.phoneNumber}` };
    },
    webhooks: { receive, sample },
    events: { fetch: fetchCalls },
    calls: {
      source: 'phone',
      read,
      start,
      createsLeads: (c) => !c.ignoreUnknown,
      readRecording(s, id) {
        if (!RECORDING.test(id)) return noRecording();
        return s.http(`${base(s)}/Recordings/${id}.mp3`, {
          headers: headers(s),
          schema: z.instanceof(Buffer),
          raw: true,
        });
      },
    },
  },
  demo: {
    check: async () => ({}),
    webhooks: {
      receive: () => {
        throw new ProviderError('auth', 'Demo mode takes no events from outside');
      },
      sample,
    },
    events: { fetch: async () => ({ events: [], cursor: 'demo', hasMore: false }) },
    calls: {
      source: 'phone',
      read,
      // Nobody's phone rings, so there is nothing to wait for.
      start: async () => ({ id: `demo-${crypto.randomUUID()}`, status: 'COMPLETED' }),
      createsLeads: () => true,
      readRecording: noRecording,
    },
  },
});
