import type { z } from 'zod';
import type { Http } from './http';
import type { OAuthSettings } from './oauth';

export interface ConfigField {
  key: string;
  label: string;
  type: 'text' | 'secret' | 'select' | 'boolean' | 'number';
  required: boolean;
  help?: string;
  options?: { value: string; label: string }[];
  /** For secrets that somebody makes up. A shorter one is refused before it is saved. */
  minLength?: number;
  /** The page offers to make up the secret. */
  canCreate?: boolean;
}

export type Capability = 'sync' | 'webhooks' | 'email' | 'conversions' | 'messages' | 'leads' | 'calls';

/** What a connector gets for one job: its own settings and access, and nothing else of the CRM. */
export interface Session<Config = Record<string, unknown>> {
  config: Config;
  /** Decrypted for this job only. OAuth access is under `accessToken`, already refreshed. */
  secrets: Record<string, string>;
  /** The connected account, for example a mailbox address. */
  account: string | null;
  http: Http;
}

// ───────────── Email ─────────────
export interface EmailPerson {
  address: string;
  name?: string;
}
export interface IncomingEmail {
  id: string;
  threadId: string;
  rfcMessageId: string | null;
  from: EmailPerson;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  /** Not trusted. The web app cleans it and shows it in a closed-off frame. */
  html: string | null;
  sentAt: Date;
  /** Written by the mailbox owner, for example in Gmail itself. */
  isSent: boolean;
  isUnread: boolean;
  /** Newsletters, bounces and automatic replies, which never become leads. */
  isAutomated: boolean;
  attachments: { id: string; fileName: string; contentType: string; sizeBytes: number }[];
}
export interface OutgoingEmail {
  /** Chosen by the CRM, so a repeated attempt can find out whether the first one arrived. */
  rfcMessageId: string;
  from: EmailPerson;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  html: string | null;
  threadId: string | null;
  /** Message-IDs of the conversation so far, oldest first. */
  references: string[];
  attachments: { fileName: string; contentType: string; content: Buffer }[];
  /** Not written by a person. The mail says so, which keeps automatic replies away. */
  isAutomated: boolean;
  /** True when an earlier attempt may have been delivered. */
  mayExist: boolean;
}
export interface EmailPage {
  messages: IncomingEmail[];
  /** Where to continue. Saved after each page, so a restart repeats one page at most. */
  cursor: string;
  hasMore: boolean;
  /** Older mail read for the first time. It raises no notifications and creates no leads. */
  isBackfill: boolean;
}
/** Everything the inbox needs from a mail provider. Outlook would implement the same three functions. */
export interface EmailOperations<C> {
  readPage(session: Session<C>, cursor: string | null): Promise<EmailPage>;
  readAttachment(session: Session<C>, messageId: string, attachmentId: string): Promise<Buffer>;
  send(session: Session<C>, email: OutgoingEmail): Promise<{ id: string; threadId: string }>;
}

// ───────────── Webhooks ─────────────
export interface IncomingRequest {
  /** The full public address that was called, because some signatures cover it. */
  url: string;
  /** Exactly as received, because signatures cover the bytes. */
  body: Buffer;
  headers: Record<string, string | undefined>;
}
export interface IncomingEvent {
  /** The service's own ID. The same event delivered twice is stored once. */
  externalId: string;
  isTest: boolean;
  /** What is needed to process it, now or again later. Never include the verification key. */
  payload: Record<string, unknown>;
}
export interface WebhookOperations<C> {
  /** Proves the request came from the service and splits it into events. Throws an `auth` error if it did not. */
  receive(session: Session<C>, request: IncomingRequest): IncomingEvent[];
  /** For connectors with a route of their own that also reads. Throws an `auth` error without the right key. */
  verify?(session: Session<C>, headers: IncomingRequest['headers']): void;
  /** Some services first ask whether the address is ours. Returns the text they expect, or throws an `auth` error. */
  challenge?(session: Session<C>, query: URLSearchParams): string;
  /** An invented event, for trying the whole path without the service. */
  sample(): IncomingEvent;
}
/** Fetches events that a webhook missed. They take the same path, so one that also arrived is stored once. */
export interface EventOperations<C> {
  fetch(session: Session<C>, cursor: string | null): Promise<EventPage>;
}
export interface EventPage {
  events: IncomingEvent[];
  cursor: string;
  hasMore: boolean;
}

// ───────────── Leads ─────────────
export interface IncomingLead {
  fullName: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
  jobTitle: string | null;
  /** Answers without a field of their own. */
  answers: { key: string; question: string; answer: string }[];
  submittedAt: Date | null;
  /** The key of the lead source in the CRM. */
  source: string;
  adPlatform: string | null;
  campaign: { externalId: string | null; name: string | null } | null;
  adGroup: string | null;
  touch: { gclid?: string | null; googleLeadId?: string | null };
  /** What the person wrote in their own words. */
  description?: string | null;
  /** What the sender calls the source. Used instead of `source` when the CRM has one with that name. */
  sourceName?: string | null;
  /** The name of the form. */
  form?: string | null;
  /** UTM values, click IDs and addresses, by their usual names. The CRM drops what it cannot use. */
  visit?: Record<string, string | null>;
  consent?: { adUserData?: boolean; adPersonalization?: boolean };
  /** Put an answer in the custom field with the same name, without an admin choosing it first. */
  matchFields?: boolean;
}
export interface LeadFormInfo {
  id: string;
  name: string;
  isActive: boolean;
  /** `isKnown`: the connector already puts the answer in the right field. */
  questions: { key: string; label: string; isKnown: boolean }[];
}
export interface LeadOperations<C> {
  /** Turns a stored event into a lead. May ask the service for the details. */
  read(session: Session<C>, payload: unknown): Promise<IncomingLead>;
  /** The forms of the connected account, so an admin can choose where each answer goes. */
  forms?(session: Session<C>): Promise<LeadFormInfo[]>;
}

// ───────────── Messages ─────────────
export interface MessageTemplate {
  name: string;
  language: string;
  body: string;
  /** Names of the gaps in the body, in order. */
  variables: string[];
}
export interface OutgoingMessage {
  /** The CRM's own ID. The service returns it with the delivery status. */
  reference: string;
  to: string;
  body: string;
  template: { name: string; language: string; values: { name: string; value: string }[] } | null;
}
export type MessageUpdate =
  | {
      kind: 'message';
      id: string;
      /** International format. Null when the person hides their number. */
      from: string | null;
      /** The service's own ID of the person. */
      userId: string | null;
      name: string | null;
      body: string;
      sentAt: Date;
      /** Set when the conversation began with an ad. */
      ad: { platform: string; id: string | null } | null;
    }
  | {
      kind: 'status';
      id: string;
      reference: string | null;
      status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
      error: string | null;
    };
export interface MessageOperations<C> {
  /** The key of the lead source for people who write first. */
  source: string;
  read(payload: unknown): MessageUpdate;
  send(session: Session<C>, message: OutgoingMessage): Promise<{ id: string }>;
  templates(session: Session<C>): Promise<MessageTemplate[]>;
}

// ───────────── Calls ─────────────
export type CallStatus = 'RINGING' | 'IN_PROGRESS' | 'COMPLETED' | 'NO_ANSWER' | 'BUSY' | 'FAILED';
export interface OutgoingCall {
  /** The CRM's own ID of the call, returned with every event about it. */
  reference: string;
  /** Rings first. */
  agentNumber: string;
  customerNumber: string;
  /** Where the service reports what happens. */
  webhookUrl: string;
}
export interface CallUpdate {
  id: string;
  reference: string | null;
  direction: 'INBOUND' | 'OUTBOUND';
  from: string | null;
  to: string | null;
  /** Null when the event is only about the recording. */
  status: CallStatus | null;
  /** The status is about the colleague's side of the call, and counts only if nothing better is known. */
  isIndirect: boolean;
  durationSec: number | null;
  startedAt: Date | null;
  recordingId: string | null;
}
export interface CallOperations<C> {
  source: string;
  read(payload: unknown): CallUpdate;
  start(session: Session<C>, call: OutgoingCall): Promise<{ id: string; status: CallStatus }>;
  /** Whether a call from an unknown number becomes a lead. */
  createsLeads(config: C): boolean;
  /** MP3. */
  readRecording(session: Session<C>, recordingId: string): Promise<Buffer>;
}

// ───────────── Conversions ─────────────
export type Milestone = 'QUALIFIED' | 'NOT_QUALIFIED' | 'CLOSED_WON';
export interface ConversionSettings {
  /** Null for a milestone that is not reported. */
  actionIds: Record<Milestone, string | null>;
  currency: string | null;
  consentPolicy: 'require' | 'pass_on';
  schedule: 'immediately' | 'hourly' | 'daily';
  maxAttempts: number;
  retryDelayMinutes: number;
}
export type Consent = 'UNSPECIFIED' | 'GRANTED' | 'DENIED';
export interface OutgoingConversion {
  actionId: string;
  /** Stays the same for every attempt. */
  transactionId: string;
  occurredAt: Date;
  value: number | null;
  currency: string | null;
  origin: 'web' | 'phone' | 'message' | 'other';
  adIdentifiers: { gclid?: string; gbraid?: string; wbraid?: string; leadId?: string } | null;
  /** SHA-256, already formatted the way the service asks. Never the address or number itself. */
  emailHash: string | null;
  phoneHash: string | null;
  /** As recorded. Never assumed. */
  consent: { adUserData: Consent; adPersonalization: Consent };
}
export interface ConversionOperations<C> {
  settings(config: C): ConversionSettings;
  /** `requestId` is null when the service only checked the conversion and recorded nothing. */
  upload(
    session: Session<C>,
    conversion: OutgoingConversion,
  ): Promise<{ requestId: string | null; warnings: string[] }>;
  /** An accepted upload is processed later. Only this says how it ended. */
  status(
    session: Session<C>,
    requestId: string,
  ): Promise<{
    /** `try_again`: it failed for a reason that passes with time. */
    state: 'processing' | 'succeeded' | 'failed' | 'try_again';
    reasons: string[];
    warnings: string[];
  }>;
}

// ───────────── The connector ─────────────
export interface Operations<C = Record<string, unknown>> {
  /** Asks the service whether the saved access works. Throws a ProviderError when it does not. */
  check(session: Session<C>): Promise<{ account?: string }>;
  email?: EmailOperations<C>;
  webhooks?: WebhookOperations<C>;
  events?: EventOperations<C>;
  leads?: LeadOperations<C>;
  messages?: MessageOperations<C>;
  calls?: CallOperations<C>;
  conversions?: ConversionOperations<C>;
}

export interface Connector<C = Record<string, unknown>> {
  key: string;
  version: string;
  name: string;
  description: string;
  category: 'email' | 'advertising' | 'messaging' | 'telephony' | 'website';
  /** One connection for the workspace, or one for each person. */
  scope: 'workspace' | 'user';
  capabilities: Capability[];
  configFields: ConfigField[];
  /** Checks the settings that are not secret. */
  config: z.ZodType<C>;
  oauth?: OAuthSettings;
  /** Where its requests arrive, below /api/v1. Leave it out for the shared webhook address. */
  path?: string;
  live: Operations<C>;
  /** Behaves like the service without contacting it. Used only while the connection is labelled Demo. */
  demo: Operations<C>;
}

/** Fixes the type of the settings inside a connector, then hides it from everything outside. */
export const defineConnector = <C>(connector: Connector<C>) => connector as unknown as Connector;

export class ConnectorRegistry {
  readonly #byKey: Map<string, Connector>;
  constructor(readonly all: readonly Connector[]) {
    this.#byKey = new Map(all.map((c) => [c.key, c]));
    if (this.#byKey.size !== all.length) throw new Error('Two connectors use the same key');
  }
  get = (key: string) => this.#byKey.get(key);
}
