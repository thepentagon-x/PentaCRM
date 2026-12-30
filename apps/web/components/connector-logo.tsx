import { cn } from '@pentacrm/ui';
import { Plug } from 'lucide-react';

/** The services' own marks, from the CC0 collection gilbarbara/logos, and our own drawing for website forms. A new connector shows a plug until it has one. */
const LOGOS: Record<string, string> = {
  'website-forms': 'website-forms',
  gmail: 'gmail',
  'google-ads-lead-forms': 'google-ads',
  'google-ads-data-manager': 'google-ads',
  'meta-lead-ads': 'meta',
  'whatsapp-business': 'whatsapp',
  telephony: 'twilio',
};

export function ConnectorLogo({ connectorKey, large }: { connectorKey: string; large?: boolean }) {
  const file = LOGOS[connectorKey];
  return (
    <span
      className={cn(
        // White in dark mode too: the marks are drawn for it.
        'grid shrink-0 place-items-center rounded-md border bg-white',
        large ? 'size-12 p-2.5' : 'size-9 p-1.5',
      )}
    >
      {file ? (
        // eslint-disable-next-line @next/next/no-img-element -- a small local drawing that needs no resizing
        <img src={`/integrations/${file}.svg`} alt="" className="size-full object-contain" />
      ) : (
        <Plug aria-hidden className="size-4 text-black" />
      )}
    </span>
  );
}
