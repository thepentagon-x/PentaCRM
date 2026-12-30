import { AI_LABELS, type AiLabel } from '@pentacrm/contracts';
import { Badge, type Tone } from '@pentacrm/ui';

const TONES: Record<AiLabel, Tone> = { HOT: 'red', NORMAL: 'blue', LOW: 'gray', SPAM: 'amber' };
export const AiLabelBadge = ({ label }: { label: AiLabel | null }) =>
  label && <Badge tone={TONES[label]}>AI: {AI_LABELS[label]}</Badge>;
