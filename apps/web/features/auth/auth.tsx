'use client';
import { Button, Field, Input } from '@pentacrm/ui';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { useAction } from '@/hooks/use-api';
import { api } from '@/lib/api';
import { safeNext } from '@/lib/safe-next';

function Form({
  title,
  intro,
  error,
  submit,
  busy,
  onSubmit,
  children,
}: {
  title: string;
  intro?: string;
  error?: string;
  submit: string;
  busy: boolean;
  onSubmit: () => void;
  children: ReactNode;
}) {
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <div>
        <h1 className="text-xl font-semibold">{title}</h1>
        {intro && <p className="mt-1 text-muted">{intro}</p>}
      </div>
      {error && (
        <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-danger">
          {error}
        </p>
      )}
      {children}
      <Button type="submit" variant="primary" disabled={busy}>
        {submit}
      </Button>
    </form>
  );
}
const shown = () => true;

export function Login() {
  const next = useSearchParams().get('next');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const login = useAction(() => api('/auth/login', { method: 'POST', body: { email, password } }), {
    // A full load, so nothing cached for a previous user survives.
    onSuccess: () => window.location.assign(safeNext(next)),
    onError: shown,
  });
  return (
    <Form
      title="Log in"
      submit="Log in"
      busy={login.isPending || login.isSuccess}
      error={login.error?.message}
      onSubmit={() => login.mutate()}
    >
      <Field label="Email">
        <Input
          type="email"
          autoComplete="username"
          required
          autoFocus
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </Field>
      <Field label="Password">
        <Input
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      <Link href="/forgot-password" className="justify-self-start text-accent hover:underline">
        Forgot your password?
      </Link>
    </Form>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const request = useAction(() => api('/auth/forgot-password', { method: 'POST', body: { email } }), {
    onError: shown,
  });
  if (request.isSuccess) {
    return (
      <div className="grid gap-3">
        <h1 className="text-xl font-semibold">Check your email</h1>
        <p>If {email} has an account, a link to choose a new password is on its way. It works for one hour.</p>
        <p className="text-muted">No email? Ask an admin to send you a link from Settings, Users.</p>
        <Link href="/login" className="text-accent hover:underline">
          Back to log in
        </Link>
      </div>
    );
  }
  return (
    <Form
      title="Reset your password"
      intro="We will email you a link to choose a new one."
      submit="Send link"
      busy={request.isPending}
      error={request.error?.message}
      onSubmit={() => request.mutate()}
    >
      <Field label="Email">
        <Input
          type="email"
          autoComplete="username"
          required
          autoFocus
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </Field>
      <Link href="/login" className="justify-self-start text-accent hover:underline">
        Back to log in
      </Link>
    </Form>
  );
}

/** Used by both invitations and password resets. */
export function SetPassword() {
  const token = useSearchParams().get('token') ?? '';
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const save = useAction(() => api('/auth/set-password', { method: 'POST', body: { token, password } }), {
    onSuccess: () => window.location.assign('/dashboard'),
    onError: shown,
  });
  const mismatch = again !== '' && again !== password;
  return (
    <Form
      title="Choose a password"
      intro="Use at least 12 characters. A few unrelated words work well."
      submit="Save password"
      busy={save.isPending || mismatch}
      error={token ? save.error?.message : 'This link is incomplete. Open it again from the email.'}
      onSubmit={() => save.mutate()}
    >
      <Field label="New password">
        <Input
          type="password"
          autoComplete="new-password"
          minLength={12}
          required
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </Field>
      <Field label="Repeat password" error={mismatch ? 'The passwords do not match' : undefined}>
        <Input
          type="password"
          autoComplete="new-password"
          required
          value={again}
          onChange={(e) => setAgain(e.target.value)}
        />
      </Field>
    </Form>
  );
}
