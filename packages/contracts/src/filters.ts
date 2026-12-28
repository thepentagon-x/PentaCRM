import { z } from 'zod';
import { color, id, recordType } from './common';

export const filterOperator = z.enum([
  'equals',
  'not_equals',
  'contains',
  'greater_than',
  'less_than',
  'is_empty',
  'is_not_empty',
]);
export type FilterOperator = z.infer<typeof filterOperator>;

export const filterRule = z.object({
  field: z.string().max(80),
  operator: filterOperator,
  value: z.union([z.string().max(500), z.number(), z.boolean(), z.null()]).optional(),
});
export type FilterRule = z.infer<typeof filterRule>;

/** One level of nesting: enough for (A and B) or (C and D), and still possible to show in a form. */
export const filterGroup = z.object({
  match: z.enum(['all', 'any']),
  conditions: z
    .array(z.union([filterRule, z.object({ match: z.enum(['all', 'any']), conditions: z.array(filterRule).max(20) })]))
    .max(20),
});
export type FilterGroup = z.infer<typeof filterGroup>;

/** The filter arrives in the query string as JSON. */
export const filterParam = z
  .string()
  .max(8000)
  .transform((raw, ctx) => {
    try {
      return filterGroup.parse(JSON.parse(raw));
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Invalid filter' });
      return z.NEVER;
    }
  });

export const viewConfig = z.object({
  filter: filterGroup.optional(),
  sort: z.string().max(60).optional(),
  columns: z.array(z.string().max(80)).max(60).optional(),
  groupBy: z.string().max(60).optional(),
  search: z.string().max(200).optional(),
});
export type ViewConfig = z.infer<typeof viewConfig>;

const savedViewFields = z.object({
  name: z.string().trim().min(1).max(80),
  layout: z.enum(['list', 'kanban', 'group']),
  config: viewConfig,
  isShared: z.boolean(),
  isPinned: z.boolean(),
});
export const savedViewInput = savedViewFields.extend({
  recordType,
  layout: savedViewFields.shape.layout.default('list'),
  isShared: z.boolean().default(false),
  isPinned: z.boolean().default(false),
});
export const savedViewPatch = savedViewFields.partial();
export const savedView = savedViewFields.extend({
  recordType,
  id,
  ownerId: id,
  ownerName: z.string(),
  canEdit: z.boolean(),
});
export type SavedView = z.infer<typeof savedView>;
export const tag = z.object({ id, name: z.string(), color });
export type Tag = z.infer<typeof tag>;
