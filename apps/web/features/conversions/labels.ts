import type { ConversionStatus } from '@pentacrm/contracts';
import type { Tone } from '@pentacrm/ui';

export const CONVERSION_TONE: Record<ConversionStatus, Tone> = {
  PENDING: 'gray',
  PROCESSING: 'blue',
  // Accepted by Google but not yet confirmed, so it is not shown as a success.
  SUBMITTED: 'blue',
  SUCCEEDED: 'green',
  FAILED: 'red',
  REQUIRES_ATTENTION: 'amber',
};
export const MILESTONE_LABEL = {
  QUALIFIED: 'Qualified',
  NOT_QUALIFIED: 'Not qualified',
  CLOSED_WON: 'Closed won',
} as const;
