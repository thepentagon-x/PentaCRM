import { forbidden } from './errors';

/** Every permission in the product, with the label shown on the Roles screen. */
export const PERMISSIONS = {
  'records.read_all': 'See every lead, deal and related record',
  'records.write': 'Create and edit records they can see',
  'records.archive': 'Archive and restore records',
  'records.delete': 'Permanently delete records',
  'records.assign': 'Assign and reassign leads and deals',
  'records.export': 'Export records and reports',
  'records.import': 'Import leads from files',
  'reports.team': 'See team-wide reports and performance',
  'views.share': 'Share saved views with everyone',
  'ai.use': 'Use the AI assistant',
  'forms.manage': 'Build and publish lead forms',
  'automations.manage': 'Create and edit automations',
  'conversions.view': 'See conversion uploads',
  'conversions.retry': 'Retry conversion uploads',
  'connectors.manage': 'Configure integrations',
  'users.manage': 'Manage users and teams',
  'roles.manage': 'Manage roles and permissions',
  'settings.manage': 'Change pipelines, fields and settings',
  'audit.view': 'See the audit log',
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export const DEFAULT_ROLES: { key: string; name: string; description: string; permissions: Permission[] }[] = [
  { key: 'admin', name: 'Admin', description: 'Full access to the workspace', permissions: ALL_PERMISSIONS },
  {
    key: 'manager',
    name: 'Manager',
    description: 'Runs the sales team and sees all of its records',
    permissions: [
      'records.read_all',
      'records.write',
      'records.archive',
      'records.assign',
      'records.export',
      'records.import',
      'reports.team',
      'views.share',
      'forms.manage',
      'automations.manage',
      'conversions.view',
      'ai.use',
    ],
  },
  {
    key: 'sales',
    name: 'Sales Executive',
    description: 'Works on the leads and deals assigned to them',
    permissions: ['records.write', 'records.export', 'ai.use'],
  },
];

export interface Actor {
  /** Null for the system: webhooks, forms and scheduled jobs. */
  userId: string | null;
  name: string;
  permissions: ReadonlySet<Permission>;
  /** The automation that acts, for the timeline and the audit log. */
  via?: string;
}

export const SYSTEM_ACTOR: Actor = { userId: null, name: 'System', permissions: new Set(ALL_PERMISSIONS) };

export const can = (actor: Actor, permission: Permission) => actor.permissions.has(permission);

export function requirePermission(actor: Actor, permission: Permission): void {
  if (!can(actor, permission)) throw forbidden();
}

/** Whether the actor may see a record with this owner. Unassigned records need read_all. */
export const canSeeOwned = (actor: Actor, ownerId: string | null) =>
  can(actor, 'records.read_all') || (actor.userId !== null && ownerId === actor.userId);
