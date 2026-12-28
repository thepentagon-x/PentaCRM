/**
 * Answers kept in Redis for a short time, shared by every API instance.
 *
 * Each scope has a version that is part of its keys. A change saves to the database first and then raises the
 * version, so whoever read the old rows stores them under a key nobody asks for again.
 */
import type { Tx } from '@pentacrm/database';
import { createHash } from 'node:crypto';
import type { z } from 'zod';
import type { Ctx } from './context';

/** The part of a Redis client that is needed here. */
export interface CacheStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, unit: 'EX', seconds: number): Promise<unknown>;
  incr(key: string): Promise<number>;
}

/** `reference` holds the same for everyone. What depends on a person goes under that person only. */
export type Scope = 'reference' | `user:${string}`;
const versionKey = (scope: Scope) => `cache:${scope}:version`;

/**
 * Returns the kept answer, or loads and keeps it. Without Redis it just loads. `name` must hold everything else
 * that decides the answer. The schema turns away answers that another version of the program left behind.
 */
export async function cached<S extends z.ZodType>(
  ctx: Ctx,
  scope: Scope,
  name: unknown,
  seconds: number,
  schema: S,
  load: () => Promise<z.output<S>>,
): Promise<z.output<S>> {
  const { cache } = ctx;
  if (!cache) return load();
  let key: string;
  try {
    // Read before the database, never after it.
    const version = (await cache.get(versionKey(scope))) ?? '0';
    key = `cache:${scope}:${version}:${createHash('sha256').update(JSON.stringify(name)).digest('base64url')}`;
    const kept = await cache.get(key);
    const parsed = kept ? schema.safeParse(JSON.parse(kept)) : null;
    if (parsed?.success) return parsed.data;
  } catch {
    return load();
  }
  const value = await load();
  await cache.set(key, JSON.stringify(value), 'EX', seconds).catch(() => undefined);
  return value;
}

/** Call after the change is committed. If Redis is away, old answers end by themselves within a minute. */
export async function forget(ctx: Ctx, scope: Scope): Promise<void> {
  await ctx.cache?.incr(versionKey(scope)).catch(() => undefined);
}

/** A transaction that changes something from the menus: people, stages, sources or custom fields. */
export async function changeReference<T>(ctx: Ctx, run: (tx: Tx) => Promise<T>): Promise<T> {
  const result = await ctx.db.$transaction(run);
  await forget(ctx, 'reference');
  return result;
}
