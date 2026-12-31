import type { Appearance } from '@pentacrm/contracts';
import Link from 'next/link';
import { BrandLink } from '@/components/brand-link';
import { ConnectorLogo } from '@/components/connector-logo';
import { Logo } from '@/components/logo';

const STAGES = [
  ['New', 'bg-gray-soft text-gray-ink', 'It arrives with its source and campaign, and is checked for duplicates.'],
  [
    'Contacted',
    'bg-blue-soft text-blue-ink',
    'Email, call or message from the lead itself. Everything stays in its history.',
  ],
  ['Qualified', 'bg-violet-soft text-violet-ink', 'Google Ads can learn which ads bring people worth talking to.'],
  ['Meeting', 'bg-amber-soft text-amber-ink', 'Tasks and reminders keep the date from slipping.'],
  ['Closed won', 'bg-green-soft text-green-ink', 'Deals and reports show what it was worth and where it came from.'],
] as const;

const SERVICES = [
  ['gmail', 'Gmail'],
  ['google-ads-lead-forms', 'Google Ads'],
  ['meta-lead-ads', 'Meta lead ads'],
  ['whatsapp-business', 'WhatsApp Business'],
  ['telephony', 'Twilio calls'],
] as const;

export function Home({ isSignedIn, mode }: { isSignedIn: boolean; mode: Appearance['mode'] }) {
  const enter = isSignedIn ? { href: '/dashboard', label: 'Open the CRM' } : { href: '/login', label: 'Log in' };
  return (
    <>
      <header className="on-brand">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-6">
          <span className="flex items-center gap-2.5 text-base font-semibold">
            <Logo className="h-10" outline={12} /> PentaCRM
          </span>
          <Link href={enter.href} className="rounded-md px-3 py-2 font-medium hover:bg-white/10">
            {enter.label}
          </Link>
        </div>
      </header>
      <main>
        <section className="on-brand overflow-hidden pb-[clamp(7rem,20vw,17rem)]">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-6 pt-10 lg:grid-cols-[1fr_1.05fr] lg:pt-16">
            <div>
              <h1 className="text-[clamp(2.25rem,5.2vw,3.75rem)] leading-[1.05] font-semibold tracking-[-0.03em] text-balance">
                Where every enquiry meets the right person
              </h1>
              <p className="mt-5 max-w-md text-[17px] leading-relaxed text-white/80">
                PentaCRM collects leads from your website, ads, WhatsApp, calls and email. Your team sees who to answer
                next, and what was said before.
              </p>
              <div className="mt-7">
                <BrandLink href={enter.href}>{enter.label}</BrandLink>
              </div>
              {!isSignedIn && <p className="mt-4 text-white/70">No account yet? Ask your admin to invite you.</p>}
            </div>
            <div className="meet mx-auto flex justify-center gap-[clamp(0.75rem,3vw,2rem)]">
              <Beside title="Customers" items={['Website forms', 'Ads', 'WhatsApp', 'Calls and email']} side="left" />
              <Logo className="h-[clamp(11rem,58vw,29rem)] shrink-0" />
              <Beside title="Your team" items={['Gets assigned', 'Follows up', 'Closes the deal']} side="right" />
            </div>
          </div>
        </section>

        <div className="mx-auto -mt-[clamp(5rem,17vw,14rem)] max-w-6xl px-6">
          <Screenshot mode={mode} />
        </div>

        <section className="mx-auto max-w-6xl px-6 pt-20 pb-16 sm:pt-28">
          <h2 className="max-w-xl text-3xl font-semibold tracking-tight text-balance">
            From the first message to a closed deal
          </h2>
          <ol className="mt-9 grid gap-x-8 gap-y-7 sm:grid-cols-2 lg:grid-cols-5">
            {STAGES.map(([name, color, text]) => (
              <li key={name}>
                <span className={`inline-block rounded-sm px-2 py-0.5 font-medium ${color}`}>{name}</span>
                <p className="mt-2.5 max-w-xs text-[15px] text-muted">{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section className="border-t bg-shell">
          <div className="mx-auto grid max-w-6xl gap-7 px-6 py-14">
            <div>
              <h2 className="text-xl font-semibold tracking-tight">Works with what you already use</h2>
              <p className="mt-1.5 max-w-sm text-[15px] text-muted">Connect them in Settings, under Integrations.</p>
            </div>
            <ul className="flex flex-wrap gap-x-10 gap-y-4">
              {SERVICES.map(([key, name]) => (
                <li key={key} className="flex items-center gap-2.5 font-medium">
                  <ConnectorLogo connectorKey={key} /> {name}
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>
      <footer className="border-t">
        <div className="mx-auto flex max-w-6xl items-center gap-2.5 px-6 py-6 text-muted">
          <Logo className="h-8" outline={18} /> PentaCRM
        </div>
      </footer>
    </>
  );
}

/** Words on either side of the logo: above its arm on the left, beside its leg on the right. */
const Beside = ({ title, items, side }: { title: string; items: string[]; side: 'left' | 'right' }) => (
  <div
    className={`text-[clamp(11px,3.1vw,17px)] leading-relaxed whitespace-nowrap ${side === 'left' ? 'self-start pt-[12%] text-right' : 'self-end pb-[8%]'}`}
  >
    <p className="font-semibold">{title}</p>
    <ul className="text-white/75">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>
  </div>
);

/** The real lead board with demo data, in the light or dark mode this browser uses. */
function Screenshot({ mode }: { mode: Appearance['mode'] }) {
  const src = (scheme: 'light' | 'dark') => `/home/leads-${scheme}.webp`;
  return (
    <picture>
      {mode === 'system' && <source srcSet={src('dark')} media="(prefers-color-scheme: dark)" />}
      <img
        src={src(mode === 'dark' ? 'dark' : 'light')}
        width={2160}
        height={1350}
        alt="The lead board: cards in one column for each stage, each with its value and owner"
        // On a phone the whole board would be too small to read, so only its left part shows.
        className="aspect-[4/3] h-auto w-full rounded-lg object-cover object-left-top shadow-pop sm:aspect-auto"
      />
    </picture>
  );
}
