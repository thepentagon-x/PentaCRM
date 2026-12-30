import { z } from 'zod';
import { id, isoDate } from './common';
import { aiLabel } from './leads';
import { automationInput } from './platform';

/** What Claude is used for. Usage is counted for each. */
export const AI_FEATURES = {
  chat: 'Questions and changes',
  summary: 'Record summaries',
  draft: 'Drafted messages',
  sorting: 'Lead sorting',
  details: 'Suggested details',
  briefing: 'Daily briefing',
  automation: 'Automations in plain words',
  check: 'Connection checks',
} as const;
export type AiFeature = keyof typeof AI_FEATURES;

/** Something people should know about the AI. The text already fits the reader: an admin is told what to do. */
export const aiAlert = z.object({ level: z.enum(['error', 'warning']), title: z.string(), message: z.string() });
export type AiAlert = z.infer<typeof aiAlert>;
export const aiStatus = z.object({
  /** Whether to show AI buttons to this person. */
  isOn: z.boolean(),
  alert: aiAlert.nullable(),
});
export type AiStatus = z.infer<typeof aiStatus>;

export const aiSettingsPatch = z
  .object({
    isEnabled: z.boolean(),
    readsMessages: z.boolean(),
    monthlyLimit: z.number().min(0).max(100_000).multipleOf(0.01),
    sortsNewLeads: z.boolean(),
  })
  .partial();
export const aiSettings = z.object({
  isEnabled: z.boolean(),
  readsMessages: z.boolean(),
  monthlyLimit: z.number(),
  sortsNewLeads: z.boolean(),
  /** Whether the server has a key. The key itself is never sent. */
  hasKey: z.boolean(),
  alert: aiAlert.nullable(),
  /** This month, in US dollars */
  spent: z.number(),
  byFeature: z.array(z.object({ name: z.string(), requests: z.number(), cost: z.number() })),
  byPerson: z.array(z.object({ name: z.string(), requests: z.number(), cost: z.number() })),
});
export type AiSettings = z.infer<typeof aiSettings>;

export const aiRecord = z.object({ type: z.enum(['lead', 'deal', 'contact', 'organization', 'task']), id });
export type AiRecord = z.infer<typeof aiRecord>;
export const chatInput = z.object({
  /** Leave out to start a new chat. */
  chatId: id.optional(),
  question: z.string().trim().min(1, 'Ask something').max(4000),
  /** The record on the screen, so "this lead" is understood. */
  page: aiRecord.optional(),
});
/** A change the AI prepared. Nothing happens until the token is sent back by the same person. */
export const aiProposal = z.object({
  token: z.string(),
  title: z.string(),
  lines: z.array(z.object({ label: z.string(), from: z.string().optional(), to: z.string() })),
  warning: z.string().optional(),
});
export type AiProposal = z.infer<typeof aiProposal>;
/** Sent one after another while an answer is made. */
export type ChatEvent =
  | { type: 'start'; chatId: string }
  | { type: 'step'; label: string }
  | { type: 'text'; text: string }
  /** What was shown so far is not the answer. */
  | { type: 'reset' }
  | { type: 'answer'; text: string; proposals: AiProposal[] }
  | { type: 'error'; title: string; message: string };

export const confirmInput = z.object({ token: z.string().min(1).max(20_000) });
export const confirmResult = z.object({ message: z.string(), record: aiRecord.nullable() });
export const summaryInput = z.object({ type: z.enum(['lead', 'deal']), id });
export const aiText = z.object({ text: z.string() });
export const draftInput = z
  .object({
    channel: z.enum(['email', 'whatsapp']),
    leadId: id.optional(),
    dealId: id.optional(),
    contactId: id.optional(),
    threadId: id.optional(),
    /** What the message should say, in the person's own words. */
    goal: z.string().trim().max(1000).optional(),
  })
  .refine((v) => v.leadId || v.dealId || v.contactId || v.threadId, 'Choose who the message is for');
export const sortResult = z.object({ label: aiLabel, reason: z.string() });
export const detailSuggestions = z.object({
  suggestions: z.array(
    z.object({
      /** A lead field, or a custom field when `isCustom` is true. */
      field: z.string(),
      isCustom: z.boolean(),
      label: z.string(),
      value: z.union([z.string(), z.number(), z.boolean()]),
      quote: z.string(),
    }),
  ),
});
export type DetailSuggestion = z.infer<typeof detailSuggestions>['suggestions'][number];
export const briefingInput = z.object({ isRefresh: z.boolean().default(false) });
export const briefing = z.object({ text: z.string(), madeAt: isoDate });
export type Briefing = z.infer<typeof briefing>;
export const describeInput = z.object({ description: z.string().trim().min(5, 'Say what should happen').max(2000) });
export const describedAutomation = z.object({
  automation: automationInput.nullable(),
  explanation: z.string(),
  questions: z.array(z.string()),
  notPossible: z.array(z.string()),
});
export type DescribedAutomation = z.infer<typeof describedAutomation>;
