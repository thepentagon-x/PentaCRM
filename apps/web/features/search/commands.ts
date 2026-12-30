import type { Appearance } from '@pentacrm/contracts';
import type { Permission } from '@pentacrm/domain/permissions';
import {
  BookOpen,
  Building2,
  Code,
  Contact,
  Handshake,
  LogOut,
  Mail,
  Monitor,
  Moon,
  Palette,
  Plug,
  Plus,
  Sparkles,
  Sun,
  type LucideIcon,
} from 'lucide-react';
import { TOPICS, articleText } from '@/features/guide/content';
import { PAGES, SETTINGS } from '@/lib/pages';

/** What the search offers besides records. */
export interface Command {
  title: string;
  /** Where it leads, or what it does. */
  note: string;
  /** Other words to find it by. */
  text: string;
  icon: LucideIcon;
  permission?: Permission;
  href?: string;
  /** Opens outside the app's own screens. */
  isExternal?: boolean;
  look?: (look: Appearance) => Partial<Appearance>;
  isLogout?: boolean;
  isAssistant?: boolean;
}

const mono = (isMono: boolean) => (look: Appearance) => ({
  primary: { ...look.primary, isMono },
  secondary: { ...look.secondary, isMono },
  tertiary: { ...look.tertiary, isMono },
});

const ACTION_LIST: Omit<Command, 'note'>[] = [
  { title: 'New lead', href: '/leads?new=1', text: 'add create enquiry', icon: Plus, permission: 'records.write' },
  { title: 'New deal', href: '/deals?new=1', text: 'add create sale', icon: Handshake, permission: 'records.write' },
  { title: 'New task', href: '/tasks?new=1', text: 'add create to do reminder', icon: Plus },
  {
    title: 'New contact',
    href: '/contacts?new=1',
    text: 'add create person',
    icon: Contact,
    permission: 'records.write',
  },
  {
    title: 'New organization',
    href: '/organizations?new=1',
    text: 'add create company',
    icon: Building2,
    permission: 'records.write',
  },
  { title: 'Write an email', href: '/email?new=1', text: 'new compose send mail', icon: Mail },
  {
    title: 'Use the light theme',
    look: () => ({ mode: 'light' }),
    text: 'appearance mode bright day white',
    icon: Sun,
  },
  { title: 'Use the dark theme', look: () => ({ mode: 'dark' }), text: 'appearance mode night black', icon: Moon },
  {
    title: 'Match the theme of my device',
    look: () => ({ mode: 'system' }),
    text: 'appearance automatic system light dark',
    icon: Monitor,
  },
  { title: 'Show colors in black and white', look: mono(true), text: 'appearance theme mono gray', icon: Palette },
  { title: 'Show my own colors', look: mono(false), text: 'appearance theme black and white off', icon: Palette },
  {
    title: 'Ask the assistant',
    isAssistant: true,
    text: 'ai claude chat question help',
    icon: Sparkles,
    permission: 'ai.use',
  },
  { title: 'Log out', isLogout: true, text: 'sign out leave', icon: LogOut },
];
export const ACTIONS: Command[] = ACTION_LIST.map((c) => ({ ...c, note: 'Action' }));

/** Single settings, so that people need not know which page they are on. */
const setting = (title: string, href: string, text = ''): Command => {
  const page = SETTINGS.find((p) => href.startsWith(p.href));
  return {
    title,
    href,
    text: `settings ${text}`,
    note: `Settings, ${page?.label ?? ''}`,
    icon: page?.icon ?? Plug,
    permission: page?.permission,
  };
};
const SINGLE_SETTINGS: Command[] = [
  setting('Theme: light or dark', '/settings/appearance#theme', 'appearance mode night'),
  setting('Primary, secondary and tertiary color', '/settings/appearance#colors', 'theme colour brand black white'),
  setting('Your phone number', '/settings/profile#phone', 'call telephone mobile'),
  setting('Automatic email from your mailbox', '/settings/profile#automatic-email', 'automation consent allow'),
  setting('Change your password', '/settings/profile#password', 'security login'),
  setting('Workspace name', '/settings/general', 'company rename'),
  setting('Currency', '/settings/general', 'money dollar euro rupee'),
  setting('Country', '/settings/general', 'phone code region'),
  setting('Time zone', '/settings/general', 'clock hours date'),
  setting('Create leads from incoming email', '/settings/general', 'gmail automatic'),
  setting('Invite a user', '/settings/users', 'add colleague member'),
  setting('Teams', '/settings/users', 'group'),
  setting('Lead stages', '/settings/pipelines', 'pipeline status column'),
  setting('Deal stages', '/settings/pipelines', 'pipeline status column probability'),
  setting('Campaigns', '/settings/sources', 'advertising budget'),
  setting('Monthly AI limit', '/settings/ai', 'claude cost budget spend'),
  setting('Sort new leads with AI', '/settings/ai', 'claude hot spam label automatic'),
  setting('Gmail', '/settings/integrations/gmail', 'connect email mailbox google integration'),
  setting('Website forms API', '/settings/integrations/website-forms', 'connect api key webhook integration'),
  setting('Google Ads lead forms', '/settings/integrations/google-ads-lead-forms', 'connect webhook integration'),
  setting('Google Ads conversions', '/settings/integrations/google-ads-data-manager', 'connect upload integration'),
  setting('Meta lead ads', '/settings/integrations/meta-lead-ads', 'connect facebook instagram integration'),
  setting('WhatsApp Business', '/settings/integrations/whatsapp-business', 'connect chat messages integration'),
  setting('Phone calls with Twilio', '/settings/integrations/telephony', 'connect telephony integration'),
];

export const PLACES: Command[] = [
  ...PAGES.map((p) => ({
    title: p.label,
    href: p.href,
    text: `${p.words ?? ''} ${SETTINGS.includes(p) ? 'settings' : ''}`,
    note: SETTINGS.includes(p) ? 'Settings' : 'Page',
    icon: p.icon,
    permission: p.permission,
  })),
  ...SINGLE_SETTINGS,
  {
    title: 'API documentation',
    href: '/api/docs',
    isExternal: true,
    text: 'developer rest openapi docs reference',
    note: 'For developers',
    icon: Code,
  },
];

export const ANSWERS: Command[] = TOPICS.flatMap((t) =>
  t.articles.map((a) => ({
    title: a.title,
    href: `/guide#${a.id}`,
    text: `${t.title} guide help documentation ${articleText(a)}`,
    note: `User guide, ${t.title}`,
    icon: BookOpen,
  })),
);
