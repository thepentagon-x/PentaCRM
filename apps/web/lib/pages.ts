import type { Permission } from '@pentacrm/domain/permissions';
import {
  Bell,
  BookOpen,
  Building2,
  ChartColumn,
  CheckSquare,
  Contact,
  CopyCheck,
  CreditCard,
  FileUp,
  FormInput,
  Handshake,
  Inbox,
  KeyRound,
  LayoutDashboard,
  ListTree,
  MessageCircle,
  Palette,
  Plug,
  ScrollText,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Tags,
  Target,
  UserRound,
  UsersRound,
  Workflow,
  Zap,
  type LucideIcon,
} from 'lucide-react';

/** Every screen, once. The menu, the page headings, the settings list and the search all read this. */
export interface PageInfo {
  href: string;
  label: string;
  icon: LucideIcon;
  /** One sentence for someone who has never seen the screen. */
  intro: string;
  /** Topic in the user guide. */
  guide: string;
  permission?: Permission;
  /** Other words people may search for. */
  words?: string;
}

export const MENU: { label?: string; pages: PageInfo[] }[] = [
  {
    pages: [
      {
        href: '/dashboard',
        label: 'Dashboard',
        icon: LayoutDashboard,
        intro: 'How sales are going, and who needs an answer next.',
        guide: 'dashboard',
        words: 'home start overview numbers chart revenue',
      },
      {
        href: '/tasks',
        label: 'Tasks',
        icon: CheckSquare,
        intro: 'What you and your team still have to do.',
        guide: 'tasks',
        words: 'to do reminder due overdue',
      },
      {
        href: '/notifications',
        label: 'Notifications',
        icon: Bell,
        intro: 'News for you, and everything that changed on the records you can see.',
        guide: 'notifications',
        words: 'activity alerts unread mentions',
      },
    ],
  },
  {
    label: 'Sell',
    pages: [
      {
        href: '/leads',
        label: 'Leads',
        icon: Target,
        intro: 'People who may become customers, from first contact to won or lost.',
        guide: 'leads',
        words: 'enquiries prospects pipeline kanban board',
      },
      {
        href: '/deals',
        label: 'Deals',
        icon: Handshake,
        intro: 'Sales you are working on, with their value and expected close.',
        guide: 'deals',
        words: 'opportunities sales pipeline kanban board',
      },
      {
        href: '/contacts',
        label: 'Contacts',
        icon: Contact,
        intro: 'The people you know, with their leads and deals.',
        guide: 'contacts',
        words: 'people address book customers',
      },
      {
        href: '/organizations',
        label: 'Organizations',
        icon: Building2,
        intro: 'The companies your contacts work for.',
        guide: 'contacts',
        words: 'companies accounts',
      },
    ],
  },
  {
    label: 'Talk',
    pages: [
      {
        href: '/email',
        label: 'Email',
        icon: Inbox,
        intro: 'Your connected mailbox, next to the leads it is about.',
        guide: 'email',
        words: 'inbox gmail mail sent drafts',
      },
      {
        href: '/messages',
        label: 'Messages',
        icon: MessageCircle,
        intro: 'WhatsApp conversations with your leads.',
        guide: 'messages',
        words: 'whatsapp chat template',
      },
    ],
  },
  {
    label: 'Improve',
    pages: [
      {
        href: '/reports',
        label: 'Reports',
        icon: ChartColumn,
        intro: 'Which sources, campaigns and people bring in sales.',
        guide: 'reports',
        words: 'statistics analytics export csv excel',
      },
      {
        href: '/automations',
        label: 'Automations',
        icon: Workflow,
        intro: 'Routine work that the CRM does for you when something happens.',
        guide: 'automations',
        permission: 'automations.manage',
        words: 'workflow rules triggers',
      },
      {
        href: '/settings',
        label: 'Settings',
        icon: Settings,
        intro: 'Your own preferences, and how the workspace is set up.',
        guide: 'profile',
        words: 'preferences options configuration',
      },
      {
        href: '/guide',
        label: 'User guide',
        icon: BookOpen,
        intro: 'What everything does and how to use it.',
        guide: 'first-steps',
        words: 'documentation help docs manual how to support',
      },
    ],
  },
];

export const SETTINGS: PageInfo[] = [
  {
    href: '/settings/profile',
    label: 'Your profile',
    icon: UserRound,
    intro: 'Your phone number, automatic email and password.',
    guide: 'profile',
    words: 'account me',
  },
  {
    href: '/settings/appearance',
    label: 'Appearance',
    icon: Palette,
    intro: 'Colors and light or dark, only for you.',
    guide: 'appearance',
    words: 'theme color colour dark mode light mode black white primary secondary tertiary',
  },
  {
    href: '/settings/general',
    label: 'General',
    icon: SlidersHorizontal,
    intro: 'Workspace name, currency, country and time zone.',
    guide: 'general',
    permission: 'settings.manage',
    words: 'workspace company',
  },
  {
    href: '/settings/users',
    label: 'Users and teams',
    icon: UsersRound,
    intro: 'Who can log in, and who works together.',
    guide: 'users',
    permission: 'users.manage',
    words: 'people invite members colleagues',
  },
  {
    href: '/settings/roles',
    label: 'Roles and permissions',
    icon: KeyRound,
    intro: 'What each kind of user may do.',
    guide: 'roles',
    permission: 'roles.manage',
    words: 'access rights security',
  },
  {
    href: '/settings/pipelines',
    label: 'Pipelines and stages',
    icon: ListTree,
    intro: 'The steps a lead or deal goes through.',
    guide: 'pipelines',
    permission: 'settings.manage',
    words: 'status columns board',
  },
  {
    href: '/settings/fields',
    label: 'Custom fields',
    icon: CreditCard,
    intro: 'Extra information to keep on each record.',
    guide: 'fields',
    permission: 'settings.manage',
    words: 'extra columns attributes',
  },
  {
    href: '/settings/sources',
    label: 'Sources and campaigns',
    icon: Tags,
    intro: 'Where leads come from.',
    guide: 'sources',
    permission: 'settings.manage',
    words: 'marketing advertising utm budget',
  },
  {
    href: '/settings/forms',
    label: 'Lead forms',
    icon: FormInput,
    intro: 'Forms for your website.',
    guide: 'forms',
    permission: 'forms.manage',
    words: 'website embed capture contact form',
  },
  {
    href: '/settings/integrations',
    label: 'Integrations',
    icon: Plug,
    intro: 'Connect Gmail, Google Ads, Meta, WhatsApp and Twilio.',
    guide: 'integrations',
    words: 'connect connectors services',
  },
  {
    href: '/settings/ai',
    label: 'AI assistant',
    icon: Sparkles,
    intro: 'What the AI may do, and what it costs.',
    guide: 'ai',
    permission: 'settings.manage',
    words: 'claude anthropic chat summary draft briefing limit cost usage credit',
  },
  {
    href: '/settings/conversions',
    label: 'Conversion uploads',
    icon: Zap,
    intro: 'What was reported to Google Ads.',
    guide: 'conversions',
    permission: 'conversions.view',
    words: 'google ads offline',
  },
  {
    href: '/settings/audit',
    label: 'Audit log',
    icon: ScrollText,
    intro: 'Logins, changes and errors of the last three months.',
    guide: 'audit',
    permission: 'audit.view',
    words: 'history security changes log login errors',
  },
];

const OTHERS: PageInfo[] = [
  {
    href: '/leads/import',
    label: 'Import leads',
    icon: FileUp,
    intro: 'Add many leads at once from a CSV or Excel file.',
    guide: 'import',
    permission: 'records.import',
    words: 'upload csv excel file spreadsheet',
  },
  {
    href: '/leads/duplicates',
    label: 'Possible duplicates',
    icon: CopyCheck,
    intro: 'New leads that share an email or phone number with an older one.',
    guide: 'duplicates',
    words: 'same person merge double',
  },
];

export const PAGES: PageInfo[] = [...MENU.flatMap((g) => g.pages), ...OTHERS, ...SETTINGS];

/** The most specific page that this address belongs to. */
export const pageFor = (pathname: string): PageInfo | undefined =>
  PAGES.filter((p) => pathname === p.href || pathname.startsWith(`${p.href}/`)).sort(
    (a, b) => b.href.length - a.href.length,
  )[0];
