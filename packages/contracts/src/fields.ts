import type { AiLabel } from './leads';

/** Filterable and displayable fields. The web app builds its filter menus from this and the API accepts nothing else. */
export type FieldType = 'text' | 'number' | 'date' | 'select';
export interface FieldInfo {
  key: string;
  label: string;
  type: FieldType;
  /** Where the web app finds the choices for a select. */
  options?: 'leadStages' | 'dealStages' | 'sources' | 'campaigns' | 'users' | 'tags' | 'organizations';
  /** Fixed choices for a text field. */
  choices?: Record<string, string>;
}
export const AI_LABELS: Record<AiLabel, string> = { HOT: 'Hot', NORMAL: 'Normal', LOW: 'Low', SPAM: 'Spam' };
export const LEAD_FIELDS: FieldInfo[] = [
  { key: 'fullName', label: 'Name', type: 'text' },
  { key: 'email', label: 'Email', type: 'text' },
  { key: 'phone', label: 'Phone', type: 'text' },
  { key: 'company', label: 'Company', type: 'text' },
  { key: 'stageId', label: 'Stage', type: 'select', options: 'leadStages' },
  { key: 'ownerId', label: 'Assigned to', type: 'select', options: 'users' },
  { key: 'sourceId', label: 'Source', type: 'select', options: 'sources' },
  { key: 'campaignId', label: 'Campaign', type: 'select', options: 'campaigns' },
  { key: 'adPlatform', label: 'Ad platform', type: 'text' },
  { key: 'tagId', label: 'Tag', type: 'select', options: 'tags' },
  { key: 'aiLabel', label: 'AI label', type: 'text', choices: AI_LABELS },
  { key: 'dealValue', label: 'Deal value', type: 'number' },
  { key: 'enquiredAt', label: 'Enquiry date', type: 'date' },
  { key: 'followUpAt', label: 'Follow-up date', type: 'date' },
  { key: 'expectedCloseDate', label: 'Expected close', type: 'date' },
  { key: 'createdAt', label: 'Created', type: 'date' },
  { key: 'updatedAt', label: 'Updated', type: 'date' },
];
export const DEAL_FIELDS: FieldInfo[] = [
  { key: 'name', label: 'Name', type: 'text' },
  { key: 'stageId', label: 'Stage', type: 'select', options: 'dealStages' },
  { key: 'ownerId', label: 'Owner', type: 'select', options: 'users' },
  { key: 'value', label: 'Value', type: 'number' },
  { key: 'probability', label: 'Probability', type: 'number' },
  { key: 'expectedCloseDate', label: 'Expected close', type: 'date' },
  { key: 'createdAt', label: 'Created', type: 'date' },
  { key: 'updatedAt', label: 'Updated', type: 'date' },
];
export const CONTACT_FIELDS: FieldInfo[] = [
  { key: 'fullName', label: 'Name', type: 'text' },
  { key: 'email', label: 'Email', type: 'text' },
  { key: 'phone', label: 'Phone', type: 'text' },
  { key: 'jobTitle', label: 'Job title', type: 'text' },
  { key: 'createdAt', label: 'Created', type: 'date' },
];
export const ORGANIZATION_FIELDS: FieldInfo[] = [
  { key: 'name', label: 'Name', type: 'text' },
  { key: 'industry', label: 'Industry', type: 'text' },
  { key: 'location', label: 'Location', type: 'text' },
  { key: 'companySize', label: 'Company size', type: 'text' },
  { key: 'createdAt', label: 'Created', type: 'date' },
];
