import type { AutomationStep } from '@pentacrm/contracts';

export const STEP_LABEL: Record<AutomationStep['type'], string> = {
  assign_lead: 'Assign the lead',
  update_field: 'Change a field',
  change_stage: 'Move to a stage',
  create_task: 'Create a task',
  send_email: 'Send an email to the lead',
  send_notification: 'Notify your team',
  call_webhook: 'Call a webhook',
  create_activity: 'Add to the history',
  start_conversion: 'Record a conversion',
  delay: 'Wait',
  if: 'Only if',
};
