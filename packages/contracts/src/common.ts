import { z } from 'zod';

export const id = z.uuid();
export const isoDate = z.iso.datetime({ offset: true });
/** A calendar day, such as an expected close date. */
export const day = z.iso.date();
/** Money crosses the API as a number with at most two decimals. */
export const money = z.number().min(0).max(1e13).multipleOf(0.01);
export const currency = z.string().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code');
export const color = z.enum(['gray', 'blue', 'teal', 'amber', 'violet', 'green', 'red', 'pink']);
export type Color = z.infer<typeof color>;

/** Optional text input: trims, and turns an empty string into null so a field can be cleared. */
export const text = (max = 255) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null)
    .nullable()
    .optional();
/** Only web links: javascript: and data: addresses would run when clicked. */
export const httpUrl = z.url({ protocol: /^https?$/ }).max(2000);
export const optionalUrl = z
  .union([z.literal('').transform(() => null), httpUrl])
  .nullable()
  .optional();
export const optionalEmail = z
  .string()
  .trim()
  .pipe(z.union([z.literal('').transform(() => null), z.email().max(254)]))
  .nullable()
  .optional();
export const flag = z.enum(['true', 'false']).transform((v) => v === 'true');

export const idParams = z.object({ id });
export const ok = z.object({ ok: z.literal(true) });

export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const paged = <T extends z.ZodType>(item: T) =>
  z.object({ data: z.array(item), page: z.number(), pageSize: z.number(), total: z.number() });
export interface Paged<T> {
  data: T[];
  page: number;
  pageSize: number;
  total: number;
}
export const listOf = <T extends z.ZodType>(item: T) => z.object({ data: z.array(item) });

/** Every error response has this shape. */
export const errorResponse = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
    requestId: z.string(),
  }),
});
export type ErrorResponse = z.infer<typeof errorResponse>;

export const ref = z.object({ id, name: z.string() });
export type Ref = z.infer<typeof ref>;
export const recordType = z.enum(['LEAD', 'DEAL', 'CONTACT', 'ORGANIZATION', 'TASK']);
export type RecordType = z.infer<typeof recordType>;
/** Values for custom fields, keyed by field key. */
export const customValues = z.record(z.string(), z.union([z.string().max(5000), z.number(), z.boolean(), z.null()]));
