import * as s from '@pentacrm/application';
import * as c from '@pentacrm/contracts';
import { router, type App, type AppDeps } from '../http';

const params = c.idParams;

/** Users, teams, roles, stages, fields, sources, campaigns, general settings and the audit log. */
export function settingsRoutes(app: App, deps: AppDeps): void {
  const people = router(app, deps, 'People');
  people('GET /users', {
    summary: 'List users',
    returns: c.listOf(c.user),
    run: async (ctx) => ({ data: await s.listUsers(ctx) }),
  });
  people('POST /users', {
    summary: 'Invite someone. The link in the answer is shown once',
    body: c.inviteUserInput,
    returns: c.inviteResult,
    status: 201,
    run: (ctx, { body }) => s.inviteUser(ctx, body),
  });
  people('PATCH /users/:id', {
    summary: 'Change a role, team or status',
    params,
    body: c.userPatch,
    returns: c.user,
    run: (ctx, { params: { id }, body }) => s.updateUser(ctx, id, body),
  });
  people('POST /users/:id/link', {
    summary: 'Create a new invitation or password link',
    params,
    returns: c.inviteResult,
    status: 201,
    run: (ctx, { params: { id } }) => s.createUserLink(ctx, id),
  });
  people('GET /teams', {
    summary: 'List teams',
    returns: c.listOf(c.team),
    run: async (ctx) => ({ data: await s.listTeams(ctx) }),
  });
  people('POST /teams', {
    summary: 'Create a team',
    body: c.teamInput,
    returns: c.listOf(c.team),
    status: 201,
    run: async (ctx, { body }) => ({ data: await s.saveTeam(ctx, null, body) }),
  });
  people('PUT /teams/:id', {
    summary: 'Replace a team and its members',
    params,
    body: c.teamInput,
    returns: c.listOf(c.team),
    run: async (ctx, { params: { id }, body }) => ({ data: await s.saveTeam(ctx, id, body) }),
  });
  people('DELETE /teams/:id', {
    summary: 'Delete a team. Its members keep their accounts',
    params,
    run: (ctx, { params: { id } }) => s.deleteTeam(ctx, id),
  });
  people('GET /roles', {
    summary: 'List roles',
    returns: c.listOf(c.role),
    run: async (ctx) => ({ data: await s.listRoles(ctx) }),
  });
  people('POST /roles', {
    summary: 'Create a role',
    body: c.roleInput,
    returns: c.role,
    status: 201,
    run: (ctx, { body }) => s.saveRole(ctx, null, body),
  });
  people('PATCH /roles/:id', {
    summary: 'Change a role',
    params,
    body: c.roleInput,
    returns: c.role,
    run: (ctx, { params: { id }, body }) => s.saveRole(ctx, id, body),
  });
  people('DELETE /roles/:id', {
    summary: 'Delete a role nobody has',
    params,
    run: (ctx, { params: { id } }) => s.deleteRole(ctx, id),
  });

  const settings = router(app, deps, 'Settings');
  settings('GET /settings', {
    summary: 'Workspace settings',
    returns: c.workspaceSettings,
    run: (ctx) => s.getSettings(ctx),
  });
  settings('PATCH /settings', {
    summary: 'Change workspace settings',
    body: c.workspaceSettings.partial(),
    returns: c.workspaceSettings,
    run: (ctx, { body }) => s.updateSettings(ctx, body),
  });
  settings('GET /lead-stages', {
    summary: 'Lead stages, including disabled ones',
    returns: c.listOf(c.leadStage),
    run: async (ctx) => ({ data: await s.listLeadStages(ctx) }),
  });
  settings('POST /lead-stages', {
    summary: 'Add a lead stage',
    body: c.leadStageInput,
    returns: c.listOf(c.leadStage),
    status: 201,
    run: async (ctx, { body }) => ({ data: await s.saveLeadStage(ctx, null, body) }),
  });
  settings('PUT /lead-stages/:id', {
    summary: 'Change a lead stage',
    params,
    body: c.leadStageInput,
    returns: c.listOf(c.leadStage),
    run: async (ctx, { params: { id }, body }) => ({ data: await s.saveLeadStage(ctx, id, body) }),
  });
  settings('GET /deal-stages', {
    summary: 'Deal stages, including disabled ones',
    returns: c.listOf(c.dealStage),
    run: async (ctx) => ({ data: await s.listDealStages(ctx) }),
  });
  settings('POST /deal-stages', {
    summary: 'Add a deal stage',
    body: c.dealStageInput,
    returns: c.listOf(c.dealStage),
    status: 201,
    run: async (ctx, { body }) => ({ data: await s.saveDealStage(ctx, null, body) }),
  });
  settings('PUT /deal-stages/:id', {
    summary: 'Change a deal stage',
    params,
    body: c.dealStageInput,
    returns: c.listOf(c.dealStage),
    run: async (ctx, { params: { id }, body }) => ({ data: await s.saveDealStage(ctx, id, body) }),
  });
  for (const kind of ['lead', 'deal'] as const) {
    settings(`PUT /${kind}-stages/order`, {
      summary: `Reorder ${kind} stages`,
      body: c.reorderInput,
      run: (ctx, { body }) => s.reorderStages(ctx, kind, body.ids),
    });
    settings(`DELETE /${kind}-stages/:id`, {
      summary: `Delete an unused ${kind} stage`,
      params,
      run: (ctx, { params: { id } }) => s.deleteStage(ctx, kind, id),
    });
  }
  settings('GET /custom-fields', {
    summary: 'Custom fields',
    returns: c.listOf(c.customField),
    run: async (ctx) => ({ data: await s.listCustomFields(ctx) }),
  });
  settings('POST /custom-fields', {
    summary: 'Add a custom field',
    body: c.customFieldInput,
    returns: c.customField,
    status: 201,
    run: (ctx, { body }) => s.createCustomField(ctx, body),
  });
  settings('PATCH /custom-fields/:id', {
    summary: 'Change a custom field',
    params,
    body: c.customFieldPatch,
    returns: c.customField,
    run: (ctx, { params: { id }, body }) => s.updateCustomField(ctx, id, body),
  });
  settings('GET /sources', {
    summary: 'Lead sources',
    returns: c.listOf(c.source),
    run: async (ctx) => ({ data: await s.listSources(ctx) }),
  });
  settings('POST /sources', {
    summary: 'Add a lead source',
    body: c.sourceInput,
    returns: c.source,
    status: 201,
    run: (ctx, { body }) => s.saveSource(ctx, null, body),
  });
  settings('PUT /sources/:id', {
    summary: 'Change a lead source',
    params,
    body: c.sourceInput,
    returns: c.source,
    run: (ctx, { params: { id }, body }) => s.saveSource(ctx, id, body),
  });
  settings('GET /campaigns', {
    summary: 'Campaigns',
    query: c.pageQuery,
    returns: c.paged(c.campaign),
    run: (ctx, { query }) => s.listCampaigns(ctx, query),
  });
  settings('POST /campaigns', {
    summary: 'Add a campaign',
    body: c.campaignInput,
    returns: c.campaign,
    status: 201,
    run: (ctx, { body }) => s.saveCampaign(ctx, null, body),
  });
  settings('PUT /campaigns/:id', {
    summary: 'Change a campaign',
    params,
    body: c.campaignInput,
    returns: c.campaign,
    run: (ctx, { params: { id }, body }) => s.saveCampaign(ctx, id, body),
  });
  settings('GET /audit', {
    summary: 'The audit log',
    query: c.auditQuery,
    returns: c.paged(c.auditEntry),
    run: (ctx, { query }) => s.listAudit(ctx, query),
  });
}
