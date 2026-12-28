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
  /** An invented event, for trying the whole path without the service. */
  sample(): IncomingEvent;
}

// ───────────── Leads ─────────────
export interface IncomingLead {
  fullName: string | null;
  email: string | null;
  phone: string | null;
  company: string | null;
  jobTitle: string | null;
  /** Answers without a field of their own. */
  answers: { question: string; answer: string }[];
  submittedAt: Date | null;
  /** The key of the lead source in the CRM. */
  source: string;
  adPlatform: string | null;
  campaign: { externalId: string; name: string | null } | null;
  adGroup: string | null;
  touch: { gclid?: string | null; googleLeadId?: string | null };
}
export interface LeadOperations<C> {
  /** Turns a stored event into a lead. May ask the service for the details. */
  read(session: Session<C>, payload: unknown): Promise<IncomingLead>;
}

// ───────────── Conversions ─────────────
export type Milestone = 'QUALIFIED' | 'CLOSED_WON';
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
  leads?: LeadOperations<C>;
  conversions?: ConversionOperations<C>;
}

export interface Connector<C = Record<string, unknown>> {
  key: string;
  version: string;
  name: string;
  description: string;
  category: 'email' | 'advertising' | 'messaging' | 'telephony';
  /** One connection for the workspace, or one for each person. */
  scope: 'workspace' | 'user';
  capabilities: Capability[];
  configFields: ConfigField[];
  /** Checks the settings that are not secret. */
  config: z.ZodType<C>;
  oauth?: OAuthSettings;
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
