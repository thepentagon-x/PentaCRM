/** Lead forms: building them, and receiving what visitors send. */
import type * as c from '@pentacrm/contracts';
import type { LeadForm, Prisma } from '@pentacrm/database';
import {
  SYSTEM_ACTOR,
  conflict,
  forbidden,
  invalid,
  normalizeEmail,
  notFound,
  requirePermission,
  type Touch,
} from '@pentacrm/domain';
import { randomBytes } from 'node:crypto';
import type { z } from 'zod';
import { ATTRIBUTION_KEYS, captureLeadIn, touchFrom } from './capture';
import { addAudit, assertActiveUser, changedFields, iso, type Ctx, type Deps } from './context';
import type { CustomValues } from './custom-fields';

type FormInput = z.output<typeof c.leadFormInput>;
const CORE = ['fullName', 'email', 'phone', 'company', 'jobTitle', 'description'] as const;
type Core = (typeof CORE)[number];
const isCore = (key: string): key is Core => (CORE as readonly string[]).includes(key);

const include = { _count: { select: { submissions: true } } } satisfies Prisma.LeadFormInclude;
const fieldsOf = (form: Pick<LeadForm, 'fields'>) => form.fields as unknown as c.FormField[];
const formOut = (f: Prisma.LeadFormGetPayload<{ include: typeof include }>): c.LeadForm => ({
  id: f.id,
  publicKey: f.publicKey,
  name: f.name,
  status: f.status,
  fields: fieldsOf(f),
  submitLabel: f.submitLabel,
  successMessage: f.successMessage,
  redirectUrl: f.redirectUrl,
  allowedOrigins: f.allowedOrigins,
  defaultOwnerId: f.defaultOwnerId,
  submissionCount: f._count.submissions,
  updatedAt: iso(f.updatedAt),
});

// ───────────── Building ─────────────

export async function listForms(ctx: Ctx): Promise<c.LeadForm[]> {
  requirePermission(ctx.actor, 'forms.manage');
  return (await ctx.db.leadForm.findMany({ include, orderBy: { createdAt: 'desc' } })).map(formOut);
}
export async function getForm(ctx: Ctx, id: string): Promise<c.LeadForm> {
  requirePermission(ctx.actor, 'forms.manage');
  const form = await ctx.db.leadForm.findUnique({ where: { id }, include });
  if (!form) throw notFound('Form');
  return formOut(form);
}

async function checked(ctx: Ctx, input: FormInput) {
  const custom = await ctx.db.customFieldDefinition.findMany({
    where: { recordType: 'LEAD', isActive: true },
    select: { key: true },
  });
  const known = new Set([...CORE, ...ATTRIBUTION_KEYS, ...custom.map((f) => `cf_${f.key}`)]);
  const seen = new Set<string>();
  for (const field of input.fields) {
    if (!known.has(field.key)) throw invalid(`“${field.label}” does not match a lead field`);
    if (seen.has(field.key)) throw invalid(`“${field.label}” is in the form twice`);
    seen.add(field.key);
  }
  if (input.defaultOwnerId) await assertActiveUser(ctx.db, input.defaultOwnerId);
  const allowedOrigins = [
    ...new Set(
      input.allowedOrigins.map((address) => {
        const url = new URL(address);
        if (!/^https?:$/.test(url.protocol))
          throw invalid('Enter website addresses that start with https://', {
            fields: { allowedOrigins: 'Enter addresses such as https://www.example.com' },
          });
        return url.origin;
      }),
    ),
  ];
  return { ...input, allowedOrigins, fields: input.fields as unknown as Prisma.InputJsonValue };
}

export async function createForm(ctx: Ctx, input: FormInput): Promise<c.LeadForm> {
  requirePermission(ctx.actor, 'forms.manage');
  const data = { ...(await checked(ctx, input)), publicKey: `form_${randomBytes(12).toString('base64url')}` };
  return ctx.db.$transaction(async (tx) => {
    const form = await tx.leadForm.create({ data, include });
    await addAudit(tx, ctx, 'form.created', form.id);
    return formOut(form);
  });
}

async function change(ctx: Ctx, id: string, action: string, data: Prisma.LeadFormUncheckedUpdateInput) {
  return ctx.db.$transaction(async (tx) => {
    if (!(await tx.leadForm.count({ where: { id } }))) throw notFound('Form');
    const form = await tx.leadForm.update({ where: { id }, data, include });
    await addAudit(tx, ctx, `form.${action}`, id, { fields: changedFields(data) });
    return formOut(form);
  });
}
export async function saveForm(ctx: Ctx, id: string, input: FormInput): Promise<c.LeadForm> {
  requirePermission(ctx.actor, 'forms.manage');
  return change(ctx, id, 'updated', await checked(ctx, input));
}
export async function setFormStatus(ctx: Ctx, id: string, status: 'PUBLISHED' | 'DISABLED'): Promise<c.LeadForm> {
  const form = await getForm(ctx, id);
  if (status === 'PUBLISHED' && !form.fields.some((f) => f.key === 'email' || f.key === 'phone'))
    throw conflict('Add an email or phone field first, or you will not be able to answer');
  return change(ctx, id, status === 'PUBLISHED' ? 'published' : 'disabled', { status });
}
export async function deleteForm(ctx: Ctx, id: string): Promise<void> {
  requirePermission(ctx.actor, 'forms.manage');
  await ctx.db.$transaction(async (tx) => {
    if ((await tx.leadForm.deleteMany({ where: { id } })).count === 0) throw notFound('Form');
    await addAudit(tx, ctx, 'form.deleted', id);
  });
}

// ───────────── Visitors ─────────────

/** Settings only the server knows: origins that may use every form. */
export interface FormAccess {
  /** The Origin header. Browsers always send it to another site; servers usually do not. */
  origin: string | undefined;
  allowedOrigins: string[];
}

async function openForm(deps: Deps, key: string, access: FormAccess): Promise<LeadForm> {
  const form = await deps.db.leadForm.findUnique({ where: { publicKey: key } });
  if (!form || form.status !== 'PUBLISHED') throw notFound('Form');
  const { origin } = access;
  if (origin && ![deps.webOrigin, ...access.allowedOrigins, ...form.allowedOrigins].includes(origin))
    throw forbidden('This website is not on the list of the form');
  return form;
}
/** Whether a browser on this website may talk to the form at all. */
export const mayUseForm = (deps: Deps, key: string, access: FormAccess) =>
  openForm(deps, key, access).then(
    () => true,
    () => false,
  );

/** What a visitor's browser needs to draw the form. Nothing about the CRM behind it. */
export async function publicForm(deps: Deps, key: string, access: FormAccess): Promise<c.PublicForm> {
  const form = await openForm(deps, key, access);
  // Hidden values can name a campaign or a segment. The server fills them in, so nobody else has to know.
  return { fields: fieldsOf(form).filter((f) => f.type !== 'hidden'), submitLabel: form.submitLabel };
}

/** Checks the answers against the form as it is now, not as the page remembers it. */
function readAnswers(fields: c.FormField[], values: c.FormSubmission['values']) {
  const core: Partial<Record<Core, string>> = {};
  const custom: CustomValues = {};
  const hidden: Record<string, string> = {};
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const raw = values[field.key];
    if (field.type === 'hidden') {
      // A fixed value is the form's own. An empty one may be filled in by the page.
      const value = field.value || (typeof raw === 'string' ? raw.slice(0, 500) : '');
      if (!value) continue;
      if (field.key.startsWith('cf_')) custom[field.key.slice(3)] = value;
      else if (isCore(field.key)) core[field.key] = value;
      else hidden[field.key] = value;
      continue;
    }
    if (field.type === 'checkbox') {
      const ticked = raw === true || raw === 'true' || raw === 'on';
      if (field.required && !ticked) errors[field.key] = 'Tick this box to continue';
      if (field.key.startsWith('cf_')) custom[field.key.slice(3)] = ticked;
      continue;
    }
    const value = raw === undefined ? '' : String(raw).replaceAll('\0', '').trim();
    if (!value) {
      if (field.required) errors[field.key] = 'Fill in this field';
      continue;
    }
    if (value.length > (field.maxLength ?? (field.type === 'textarea' ? 5000 : 300)))
      errors[field.key] = 'This is too long';
    else if (field.type === 'email' && !normalizeEmail(value)) errors[field.key] = 'Enter a valid email address';
    else if (field.type === 'tel' && value.replace(/\D/g, '').length < 5) errors[field.key] = 'Enter a phone number';
    else if (field.type === 'number' && !Number.isFinite(Number(value))) errors[field.key] = 'Enter a number';
    else if (field.type === 'select' && !field.options?.includes(value))
      errors[field.key] = 'Choose one of the options';
    else if (field.key.startsWith('cf_')) custom[field.key.slice(3)] = value;
    else if (isCore(field.key)) core[field.key] = value;
  }
  return { core, custom, hidden, errors };
}
const withDefaults = (touch: Touch | undefined, hidden: Touch | undefined): Touch | undefined =>
  // What the visit itself says is better than what the form assumes.
  touch || hidden ? { ...hidden, ...touch } : undefined;

/** Saves an answer as a lead. Repeating it with the same key gives the same result and no second lead. */
export async function submitForm(
  deps: Deps & { requestId?: string },
  key: string,
  input: c.FormSubmission,
  access: FormAccess,
): Promise<c.FormResult> {
  const form = await openForm(deps, key, access);
  const result = { message: form.successMessage, redirectUrl: form.redirectUrl };
  // Only a program fills in the field nobody can see. It is told nothing.
  if (input.website_url) return result;
  const { core, custom, hidden, errors } = readAnswers(fieldsOf(form), input.values);
  if (Object.keys(errors).length > 0) throw invalid('Check the highlighted fields', { fields: errors });

  const ctx: Ctx = { ...deps, actor: SYSTEM_ACTOR };
  await deps.db.$transaction(async (tx) => {
    const { count } = await tx.formSubmission.createMany({
      data: [
        {
          formId: form.id,
          submissionKey: input.submissionKey,
          payload: { ...core, ...Object.fromEntries(Object.entries(custom).map(([k, v]) => [`cf_${k}`, v])) },
        },
      ],
      skipDuplicates: true,
    });
    if (count === 0) return;
    const fixed = touchFrom(hidden);
    const lastTouch = withDefaults(touchFrom(input.lastTouch) ?? touchFrom(input.firstTouch), fixed);
    const { id } = await captureLeadIn(
      tx,
      ctx,
      {
        fullName: core.fullName ?? null,
        email: core.email ?? null,
        phone: core.phone ?? null,
        company: core.company ?? null,
        jobTitle: core.jobTitle ?? null,
        description: core.description,
        sourceKey: 'website',
        ownerId: form.defaultOwnerId,
        firstTouch: touchFrom(input.firstTouch) ?? lastTouch,
        lastTouch,
        consent: input.consent,
        customFields: custom,
      },
      { activity: `added this lead from the form “${form.name}”` },
    );
    await tx.formSubmission.update({
      where: { formId_submissionKey: { formId: form.id, submissionKey: input.submissionKey } },
      data: { leadId: id },
    });
  });
  return result;
}
