import * as s from '@pentacrm/application';
import * as c from '@pentacrm/contracts';
import { z } from 'zod';
import { router, type App, type AppDeps } from '../http';

const params = c.idParams;

/** Leads, deals, contacts, organizations and tasks. */
export function crmRoutes(app: App, deps: AppDeps): void {
  const leads = router(app, deps, 'Leads');
  leads('GET /leads', {
    summary: 'List leads',
    query: c.leadListQuery,
    returns: c.paged(c.leadListItem),
    run: (ctx, { query }) => s.listLeads(ctx, query),
  });
  leads('POST /leads', {
    summary: 'Create a lead. Answers 409 DUPLICATE with candidates unless allowDuplicate is set',
    body: c.createLeadInput,
    returns: c.lead,
    status: 201,
    idempotent: true,
    run: (ctx, { body }) => s.createLead(ctx, body),
  });
  leads('GET /leads/board', {
    summary: 'Leads grouped by stage',
    query: c.boardQuery,
    returns: c.leadBoard,
    run: (ctx, { query }) => s.leadBoard(ctx, query),
  });
  leads('POST /leads/bulk', {
    summary: 'Assign, update, move, archive or restore several leads',
    body: c.bulkLeadInput,
    returns: c.bulkResult,
    run: (ctx, { body }) => s.bulkLeads(ctx, body),
  });
  leads('GET /leads/:id', {
    summary: 'Get a lead',
    params,
    returns: c.lead,
    run: (ctx, { params: { id } }) => s.getLead(ctx, id),
  });
  leads('PATCH /leads/:id', {
    summary: 'Update a lead',
    params,
    body: c.updateLeadInput,
    returns: c.lead,
    run: (ctx, { params: { id }, body }) => s.updateLead(ctx, id, body),
  });
  leads('DELETE /leads/:id', {
    summary: 'Delete a lead for good',
    params,
    run: (ctx, { params: { id } }) => s.deleteLead(ctx, id),
  });
  leads('POST /leads/:id/stage', {
    summary: 'Move a lead to a stage or position',
    params,
    body: c.moveInput,
    returns: c.lead,
    run: (ctx, { params: { id }, body }) => s.moveLead(ctx, id, body),
  });
  leads('POST /leads/:id/convert', {
    summary: 'Create a deal from a lead',
    params,
    body: c.convertLeadInput,
    returns: c.deal,
    status: 201,
    idempotent: true,
    run: (ctx, { params: { id }, body }) => s.convertLead(ctx, id, body),
  });
  leads('GET /leads/:id/activities', {
    summary: "A lead's timeline",
    params,
    query: c.activityQuery,
    returns: c.paged(c.activity),
    run: (ctx, { params: { id }, query }) => s.listActivities(ctx, { ...query, leadId: id }),
  });
  leads('POST /leads/:id/tasks', {
    summary: 'Add a task to a lead',
    params,
    body: c.createTaskInput,
    returns: c.task,
    status: 201,
    idempotent: true,
    run: (ctx, { params: { id }, body }) => s.createTask(ctx, { ...body, leadId: id }),
  });
  leads('GET /duplicates', {
    summary: 'Possible duplicates waiting for a decision',
    query: c.pageQuery,
    returns: c.paged(c.duplicateMatch),
    run: (ctx, { query }) => s.listDuplicates(ctx, query),
  });
  leads('POST /duplicates/:id/resolve', {
    summary: 'Keep both leads, or update the existing one',
    params,
    body: c.resolveDuplicateInput,
    run: (ctx, { params: { id }, body }) => s.resolveDuplicate(ctx, id, body.action),
  });

  const deals = router(app, deps, 'Deals');
  deals('GET /deals', {
    summary: 'List deals',
    query: c.dealListQuery,
    returns: c.paged(c.dealListItem),
    run: (ctx, { query }) => s.listDeals(ctx, query),
  });
  deals('POST /deals', {
    summary: 'Create a deal',
    body: c.createDealInput,
    returns: c.deal,
    status: 201,
    idempotent: true,
    run: (ctx, { body }) => s.createDeal(ctx, body),
  });
  deals('GET /deals/board', {
    summary: 'Deals grouped by stage',
    query: c.boardQuery,
    returns: c.dealBoard,
    run: (ctx, { query }) => s.dealBoard(ctx, query),
  });
  deals('GET /deals/:id', {
    summary: 'Get a deal',
    params,
    returns: c.deal,
    run: (ctx, { params: { id } }) => s.getDeal(ctx, id),
  });
  deals('PATCH /deals/:id', {
    summary: 'Update a deal',
    params,
    body: c.updateDealInput,
    returns: c.deal,
    run: (ctx, { params: { id }, body }) => s.updateDeal(ctx, id, body),
  });
  deals('DELETE /deals/:id', {
    summary: 'Delete a deal for good',
    params,
    run: (ctx, { params: { id } }) => s.deleteDeal(ctx, id),
  });
  deals('POST /deals/:id/stage', {
    summary: 'Move a deal to a stage or position',
    params,
    body: c.moveInput,
    returns: c.deal,
    run: (ctx, { params: { id }, body }) => s.moveDeal(ctx, id, body),
  });

  const contacts = router(app, deps, 'Contacts');
  contacts('GET /contacts', {
    summary: 'List contacts',
    query: c.contactListQuery,
    returns: c.paged(c.contactListItem),
    run: (ctx, { query }) => s.listContacts(ctx, query),
  });
  contacts('POST /contacts', {
    summary: 'Create a contact',
    body: c.contactInput,
    returns: c.contact,
    status: 201,
    idempotent: true,
    run: (ctx, { body }) => s.createContact(ctx, body),
  });
  contacts('GET /contacts/:id', {
    summary: 'Get a contact with its visible leads and deals',
    params,
    returns: c.contact,
    run: (ctx, { params: { id } }) => s.getContact(ctx, id),
  });
  contacts('PATCH /contacts/:id', {
    summary: 'Update a contact',
    params,
    body: c.contactPatch,
    returns: c.contact,
    run: (ctx, { params: { id }, body }) => s.updateContact(ctx, id, body),
  });
  contacts('DELETE /contacts/:id', {
    summary: 'Delete a contact for good',
    params,
    run: (ctx, { params: { id } }) => s.deleteContact(ctx, id),
  });

  const organizations = router(app, deps, 'Organizations');
  organizations('GET /organizations', {
    summary: 'List organizations',
    query: c.organizationListQuery,
    returns: c.paged(c.organizationListItem),
    run: (ctx, { query }) => s.listOrganizations(ctx, query),
  });
  organizations('POST /organizations', {
    summary: 'Create an organization',
    body: c.organizationInput,
    returns: c.organization,
    status: 201,
    idempotent: true,
    run: (ctx, { body }) => s.saveOrganization(ctx, null, body),
  });
  organizations('GET /organizations/:id', {
    summary: 'Get an organization with its visible contacts, leads and deals',
    params,
    returns: c.organization,
    run: (ctx, { params: { id } }) => s.getOrganization(ctx, id),
  });
  organizations('PATCH /organizations/:id', {
    summary: 'Update an organization',
    params,
    body: c.organizationPatch,
    returns: c.organization,
    run: (ctx, { params: { id }, body }) => s.saveOrganization(ctx, id, body),
  });
  organizations('DELETE /organizations/:id', {
    summary: 'Delete an organization for good',
    params,
    run: (ctx, { params: { id } }) => s.deleteOrganization(ctx, id),
  });

  for (const [kind, archive] of [
    ['leads', s.archiveLead],
    ['deals', s.archiveDeal],
    ['contacts', s.archiveContact],
    ['organizations', s.archiveOrganization],
  ] as const) {
    const add = router(app, deps, `${kind.charAt(0).toUpperCase()}${kind.slice(1)}`);
    add(`POST /${kind}/:id/archive`, {
      summary: 'Archive',
      params,
      run: (ctx, { params: { id } }) => archive(ctx, id, true),
    });
    add(`POST /${kind}/:id/restore`, {
      summary: 'Restore from the archive',
      params,
      run: (ctx, { params: { id } }) => archive(ctx, id, false),
    });
  }

  const tasks = router(app, deps, 'Tasks');
  tasks('GET /tasks', {
    summary: 'List tasks',
    query: c.taskListQuery,
    returns: c.paged(c.task),
    run: (ctx, { query }) => s.listTasks(ctx, query),
  });
  tasks('POST /tasks', {
    summary: 'Create a task',
    body: c.createTaskInput,
    returns: c.task,
    status: 201,
    idempotent: true,
    run: (ctx, { body }) => s.createTask(ctx, body),
  });
  tasks('GET /tasks/:id', {
    summary: 'Get a task',
    params,
    returns: c.task,
    run: (ctx, { params: { id } }) => s.getTask(ctx, id),
  });
  tasks('PATCH /tasks/:id', {
    summary: 'Update a task',
    params,
    body: c.updateTaskInput,
    returns: c.task,
    run: (ctx, { params: { id }, body }) => s.updateTask(ctx, id, body),
  });
  tasks('DELETE /tasks/:id', {
    summary: 'Delete a task',
    params,
    run: (ctx, { params: { id } }) => s.deleteTask(ctx, id),
  });

  const general = router(app, deps, 'General');
  general('GET /lookups', {
    summary: 'Choices for menus: people, stages, sources, tags and custom fields',
    returns: c.lookups,
    run: (ctx) => s.getLookups(ctx),
  });
  general('GET /search', {
    summary: 'Search leads, deals, contacts, organizations and tasks',
    query: c.searchQuery,
    returns: c.listOf(c.searchResult),
    run: async (ctx, { query }) => ({ data: await s.search(ctx, query.q) }),
  });
  general('GET /views', {
    summary: 'Saved views: your own and shared ones',
    query: z.object({ recordType: c.recordType.optional() }),
    returns: c.listOf(c.savedView),
    run: async (ctx, { query }) => ({ data: await s.listViews(ctx, query.recordType) }),
  });
  general('POST /views', {
    summary: 'Save a view',
    body: c.savedViewInput,
    returns: c.savedView,
    status: 201,
    run: (ctx, { body }) => s.createView(ctx, body),
  });
  general('PATCH /views/:id', {
    summary: 'Update a saved view',
    params,
    body: c.savedViewPatch,
    returns: c.savedView,
    run: (ctx, { params: { id }, body }) => s.updateView(ctx, id, body),
  });
  general('DELETE /views/:id', {
    summary: 'Delete a saved view',
    params,
    run: (ctx, { params: { id } }) => s.deleteView(ctx, id),
  });
  general('GET /notifications', {
    summary: 'Your notifications',
    query: c.notificationQuery,
    returns: c.paged(c.notification),
    run: (ctx, { query }) => s.listNotifications(ctx, query),
  });
  general('POST /notifications/read', {
    summary: 'Mark notifications as read. Without ids, all of them',
    body: z.object({ ids: z.array(c.id).max(200).optional() }),
    run: (ctx, { body }) => s.readNotifications(ctx, body.ids),
  });
}
