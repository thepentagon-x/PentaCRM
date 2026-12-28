'use client';
import type { Role, Team, User } from '@pentacrm/contracts';
import { PERMISSIONS, type Permission } from '@pentacrm/domain/permissions';
import {
  Badge,
  Button,
  Checkbox,
  Confirm,
  Dialog,
  Drawer,
  EmptyState,
  Field,
  Input,
  Section,
  Select,
  SkeletonRows,
  Textarea,
  toast,
} from '@pentacrm/ui';
import { Copy, Pencil, Plus, UsersRound } from 'lucide-react';
import { useState } from 'react';
import { DataTable } from '@/components/data-table';
import { useAction, useApi, useMe } from '@/hooks/use-api';
import { api } from '@/lib/api';
import { relative, titleCase } from '@/lib/format';
import { fieldErrors } from './general';
import { SettingsHeading } from './layout';

const useRoles = () => useApi<{ data: Role[] }>('/roles').data?.data ?? [];
const useTeams = () => useApi<{ data: Team[] }>('/teams').data?.data ?? [];
interface Invite {
  user: User;
  link: string;
  expiresAt: string;
}

export function UsersPage() {
  const users = useApi<{ data: User[] }>('/users');
  const [open, setOpen] = useState<User | 'new' | null>(null);
  const [invite, setInvite] = useState<Invite | null>(null);
  return (
    <div className="grid grid-cols-1 gap-8">
      <div>
        <SettingsHeading
          title="Users"
          action={
            <Button variant="primary" onClick={() => setOpen('new')}>
              <Plus /> Invite user
            </Button>
          }
        />
        <Section>
          <DataTable
            label="Users"
            rows={users.data?.data}
            error={users.error}
            onRetry={() => void users.refetch()}
            onRowClick={setOpen}
            empty={<EmptyState title="No users" />}
            columns={[
              { key: 'name', label: 'Name', cell: (u) => u.name },
              { key: 'email', label: 'Email', cell: (u) => u.email },
              { key: 'role', label: 'Role', cell: (u) => u.role.name },
              { key: 'teams', label: 'Teams', cell: (u) => u.teams.map((t) => t.name).join(', ') || '–' },
              {
                key: 'status',
                label: 'Status',
                cell: (u) => (
                  <Badge tone={u.status === 'ACTIVE' ? 'green' : u.status === 'INVITED' ? 'amber' : 'gray'}>
                    {titleCase(u.status)}
                  </Badge>
                ),
              },
              {
                key: 'lastLoginAt',
                label: 'Last login',
                cell: (u) => (u.lastLoginAt ? relative(u.lastLoginAt) : 'Never'),
              },
            ]}
          />
        </Section>
      </div>
      <Teams users={users.data?.data ?? []} />
      {open && (
        <UserDrawer
          key={open === 'new' ? 'new' : open.id}
          user={open === 'new' ? undefined : open}
          onClose={() => setOpen(null)}
          onInvite={setInvite}
        />
      )}
      {invite && <InviteLink invite={invite} onClose={() => setInvite(null)} />}
    </div>
  );
}

function InviteLink({ invite, onClose }: { invite: Invite; onClose: () => void }) {
  return (
    <Dialog
      open
      onOpenChange={onClose}
      title={`Link for ${invite.user.name}`}
      description={`Shown once. It works until ${new Date(invite.expiresAt).toLocaleString('en')}. Send it to them privately: whoever opens it sets the password.`}
    >
      <div className="flex gap-2">
        <Input readOnly aria-label="Link" value={invite.link} onFocus={(e) => e.target.select()} />
        <Button
          onClick={() => void navigator.clipboard.writeText(invite.link).then(() => toast.success('Link copied'))}
        >
          <Copy /> Copy link
        </Button>
      </div>
    </Dialog>
  );
}

function UserDrawer({
  user,
  onClose,
  onInvite,
}: {
  user?: User;
  onClose: () => void;
  onInvite: (invite: Invite) => void;
}) {
  const { data: me } = useMe();
  const roles = useRoles();
  const teams = useTeams();
  const [form, setForm] = useState({
    name: user?.name ?? '',
    email: user?.email ?? '',
    roleId: user?.role.id ?? '',
    teamIds: user?.teams.map((t) => t.id) ?? [],
  });
  const [disabling, setDisabling] = useState(false);
  const save = useAction(
    () => {
      const { email, ...rest } = form;
      return user
        ? api<User>(`/users/${user.id}`, { method: 'PATCH', body: rest }).then(() => null)
        : api<Invite>('/users', { method: 'POST', body: { ...rest, email } });
    },
    {
      success: user ? 'User saved' : 'Invitation created',
      onSuccess: (invite) => {
        onClose();
        if (invite) onInvite(invite);
      },
    },
  );
  const status = useAction(
    (s: 'ACTIVE' | 'DISABLED') => api(`/users/${user?.id}`, { method: 'PATCH', body: { status: s } }),
    { success: 'User updated', onSuccess: onClose },
  );
  const link = useAction(() => api<Invite>(`/users/${user?.id}/link`, { method: 'POST' }), {
    onSuccess: (invite) => {
      onClose();
      onInvite(invite);
    },
  });
  const errors = fieldErrors(save.error);
  return (
    <Drawer
      open
      onOpenChange={onClose}
      title={user ? user.name : 'Invite user'}
      footer={
        <>
          {user && user.id !== me?.id && user.status !== 'INVITED' && (
            <Button
              variant="ghost"
              className="mr-auto text-danger"
              onClick={() => (user.status === 'DISABLED' ? status.mutate('ACTIVE') : setDisabling(true))}
            >
              {user.status === 'DISABLED' ? 'Allow sign-in' : 'Disable user'}
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={save.isPending || !form.name.trim() || !form.roleId || !form.email}
            onClick={() => save.mutate()}
          >
            {user ? 'Save user' : 'Create invitation'}
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="Name" required error={errors.name}>
          <Input autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Email" required error={errors.email} hint={user ? 'The email cannot be changed.' : undefined}>
          <Input
            type="email"
            disabled={!!user}
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </Field>
        <Field label="Role" required hint={roles.find((r) => r.id === form.roleId)?.description}>
          <Select
            value={form.roleId}
            disabled={user?.id === me?.id}
            onChange={(e) => setForm({ ...form, roleId: e.target.value })}
          >
            <option value="">Choose a role</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </Select>
        </Field>
        {teams.length > 0 && (
          <fieldset className="grid gap-1.5">
            <legend className="mb-1 text-[13px] font-medium">Teams</legend>
            {teams.map((t) => (
              <label key={t.id} className="flex items-center gap-2">
                <Checkbox
                  checked={form.teamIds.includes(t.id)}
                  onCheckedChange={(on) =>
                    setForm({ ...form, teamIds: on ? [...form.teamIds, t.id] : form.teamIds.filter((x) => x !== t.id) })
                  }
                />
                {t.name}
              </label>
            ))}
          </fieldset>
        )}
        {user && user.status !== 'DISABLED' && (
          <div>
            <Button disabled={link.isPending} onClick={() => link.mutate()}>
              {user.status === 'INVITED' ? 'Create a new invitation link' : 'Create a password reset link'}
            </Button>
          </div>
        )}
      </div>
      <Confirm
        open={disabling}
        onOpenChange={setDisabling}
        title={`Disable ${user?.name}?`}
        description="They are signed out everywhere and cannot sign in. Their records stay assigned to them until you reassign them."
        action="Disable user"
        danger
        onConfirm={() => status.mutate('DISABLED')}
      />
    </Drawer>
  );
}

function Teams({ users }: { users: User[] }) {
  const { data } = useApi<{ data: Team[] }>('/teams');
  const [open, setOpen] = useState<Team | 'new' | null>(null);
  return (
    <div>
      <SettingsHeading
        title="Teams"
        action={
          <Button onClick={() => setOpen('new')}>
            <Plus /> New team
          </Button>
        }
      />
      <Section>
        {!data ? (
          <SkeletonRows rows={3} />
        ) : data.data.length === 0 ? (
          <EmptyState icon={<UsersRound />} title="No teams yet" />
        ) : (
          <ul>
            {data.data.map((t) => (
              <li key={t.id} className="flex items-center gap-3 border-b px-4 py-2.5 last:border-b-0">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{t.name}</p>
                  <p className="text-muted">
                    {t.members.map((m) => (m.isLead ? `${m.name} (lead)` : m.name)).join(', ') || 'No members'}
                  </p>
                </div>
                <Button size="icon-sm" variant="ghost" aria-label={`Edit ${t.name}`} onClick={() => setOpen(t)}>
                  <Pencil />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {open && <TeamDialog team={open === 'new' ? undefined : open} users={users} onClose={() => setOpen(null)} />}
    </div>
  );
}
function TeamDialog({ team, users, onClose }: { team?: Team; users: User[]; onClose: () => void }) {
  const [name, setName] = useState(team?.name ?? '');
  const [members, setMembers] = useState<{ id: string; isLead: boolean }[]>(team?.members ?? []);
  const save = useAction(
    () => {
      const body = { name, members: members.map(({ id, isLead }) => ({ id, isLead })) };
      return team ? api(`/teams/${team.id}`, { method: 'PUT', body }) : api('/teams', { method: 'POST', body });
    },
    { success: 'Team saved', onSuccess: onClose },
  );
  const remove = useAction(() => api(`/teams/${team?.id}`, { method: 'DELETE' }), {
    success: 'Team deleted',
    onSuccess: onClose,
  });
  return (
    <Dialog
      open
      onOpenChange={onClose}
      title={team ? 'Edit team' : 'New team'}
      footer={
        <>
          {team && (
            <Button variant="ghost" className="mr-auto text-danger" onClick={() => remove.mutate()}>
              Delete team
            </Button>
          )}
          <Button variant="primary" disabled={!name.trim() || save.isPending} onClick={() => save.mutate()}>
            Save team
          </Button>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="Name" required>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <fieldset className="grid gap-1.5">
          <legend className="mb-1 text-[13px] font-medium">Members</legend>
          {users
            .filter((u) => u.status !== 'DISABLED')
            .map((u) => {
              const member = members.find((m) => m.id === u.id);
              return (
                <div key={u.id} className="flex items-center justify-between">
                  <label className="flex items-center gap-2">
                    <Checkbox
                      checked={!!member}
                      onCheckedChange={(on) =>
                        setMembers(
                          on ? [...members, { id: u.id, isLead: false }] : members.filter((m) => m.id !== u.id),
                        )
                      }
                    />
                    {u.name}
                  </label>
                  {member && (
                    <label className="flex items-center gap-2 text-muted">
                      <Checkbox
                        checked={member.isLead}
                        onCheckedChange={(on) =>
                          setMembers(members.map((m) => (m.id === u.id ? { ...m, isLead: on === true } : m)))
                        }
                      />{' '}
                      Leads the team
                    </label>
                  )}
                </div>
              );
            })}
        </fieldset>
      </div>
    </Dialog>
  );
}

export function RolesPage() {
  const { data } = useApi<{ data: Role[] }>('/roles');
  const [open, setOpen] = useState<Role | 'new' | null>(null);
  return (
    <>
      <SettingsHeading
        title="Roles and permissions"
        intro="A role decides what someone can do. Permissions are checked on the server for every request."
        action={
          <Button variant="primary" onClick={() => setOpen('new')}>
            <Plus /> New role
          </Button>
        }
      />
      {!data ? (
        <SkeletonRows />
      ) : (
        <Section>
          <div className="overflow-x-auto">
            <table aria-label="Permissions by role" className="w-full text-left">
              <thead>
                <tr className="border-b">
                  <th className="px-4 py-2 font-medium">Permission</th>
                  {data.data.map((r) => (
                    <th key={r.id} className="px-3 py-2 text-center font-medium">
                      <button type="button" className="hover:underline" onClick={() => setOpen(r)}>
                        {r.name}
                      </button>
                      <span className="block text-xs font-normal text-muted">
                        {r.userCount} {r.userCount === 1 ? 'user' : 'users'}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Object.entries(PERMISSIONS).map(([key, label]) => (
                  <tr key={key} className="border-b last:border-b-0">
                    <td className="px-4 py-1.5">{label}</td>
                    {data.data.map((r) => (
                      <td key={r.id} className="px-3 py-1.5 text-center">
                        {r.permissions.includes(key) ? 'Yes' : <span className="text-muted">No</span>}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      )}
      {open && <RoleDrawer role={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    </>
  );
}
function RoleDrawer({ role, onClose }: { role?: Role; onClose: () => void }) {
  const [form, setForm] = useState({
    name: role?.name ?? '',
    description: role?.description ?? '',
    permissions: role?.permissions ?? [],
  });
  // Admin always keeps every permission, so nobody can lock the workspace.
  const locked = role?.key === 'admin';
  const save = useAction(
    () =>
      role ? api(`/roles/${role.id}`, { method: 'PATCH', body: form }) : api('/roles', { method: 'POST', body: form }),
    { success: 'Role saved', onSuccess: onClose },
  );
  const remove = useAction(() => api(`/roles/${role?.id}`, { method: 'DELETE' }), {
    success: 'Role deleted',
    onSuccess: onClose,
  });
  return (
    <Drawer
      open
      onOpenChange={onClose}
      title={role?.name ?? 'New role'}
      description={locked ? 'Admins always have every permission.' : undefined}
      footer={
        <>
          {role && !role.isSystem && (
            <Button
              variant="ghost"
              className="mr-auto text-danger"
              disabled={role.userCount > 0}
              onClick={() => remove.mutate()}
            >
              {role.userCount > 0 ? 'Move its users to delete it' : 'Delete role'}
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          {!locked && (
            <Button variant="primary" disabled={!form.name.trim() || save.isPending} onClick={() => save.mutate()}>
              Save role
            </Button>
          )}
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="Name" required>
          <Input disabled={locked} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Description">
          <Textarea
            disabled={locked}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </Field>
        <fieldset disabled={locked} className="grid gap-2">
          <legend className="mb-1 text-[13px] font-medium">Permissions</legend>
          {(Object.keys(PERMISSIONS) as Permission[]).map((key) => (
            <label key={key} className="flex items-center gap-2">
              <Checkbox
                checked={form.permissions.includes(key)}
                disabled={locked}
                onCheckedChange={(on) =>
                  setForm({
                    ...form,
                    permissions: on ? [...form.permissions, key] : form.permissions.filter((p) => p !== key),
                  })
                }
              />
              {PERMISSIONS[key]}
            </label>
          ))}
        </fieldset>
      </div>
    </Drawer>
  );
}
