'use client';
import { Button } from '@pentacrm/ui';
import { X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import { useCan } from '@/hooks/use-api';
import { Problem } from './problem';
import { useAi } from './use-ai';

/** On top of every page while Claude cannot be used, for example when the key expired or the credit ran out. */
export function AiAlertBar() {
  const can = useCan();
  const { alert } = useAi();
  const [hidden, setHidden] = useState<string | null>(null);
  // The settings page shows the same problem beside the button that checks it.
  if (usePathname() === '/settings/ai' || !alert || alert.title === hidden) return null;
  return (
    <Problem alert={alert} className="border-b px-4 md:px-6">
      {can('settings.manage') && (
        <Link href="/settings/ai" className="shrink-0 font-medium underline">
          AI settings
        </Link>
      )}
      <Button
        variant="ghost"
        size="icon-sm"
        className="-my-1 text-current"
        aria-label="Hide this message"
        onClick={() => setHidden(alert.title)}
      >
        <X />
      </Button>
    </Problem>
  );
}
