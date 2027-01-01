import { REPORTS, TRIGGERS } from '@pentacrm/contracts';
import { DEFAULT_ROLES, PERMISSIONS, type Permission } from '@pentacrm/domain/permissions';
import { STEP_LABEL } from '@/features/automations/labels';

/**
 * The user guide. The page, its search and the search everywhere read this. Names between ** are what the screen
 * shows, so change them here when a button is renamed. Lists that exist in code are taken from there.
 */
export interface Article {
  id: string;
  title: string;
  text?: string;
  steps?: string[];
  points?: string[];
  /** Something easily missed. */
  tip?: string;
  permission?: Permission;
  /** Where to try it. */
  open?: { href: string; label: string };
}
export interface Topic {
  id: string;
  title: string;
  group: 'Getting started' | 'Selling' | 'Talking to people' | 'Results' | 'Setting up';
  intro: string;
  articles: Article[];
}

export const TOPICS: Topic[] = [
  {
    id: 'first-steps',
    title: 'First steps',
    group: 'Getting started',
    intro: 'PentaCRM keeps every enquiry in one place, from the first contact to the sale.',
    articles: [
      {
        id: 'words',
        title: 'The words we use',
        points: [
          '**Lead**: someone who may become a customer. Every enquiry starts here.',
          '**Deal**: a sale you are working on, with a value and an expected close. It usually starts from a lead.',
          '**Contact**: a person you know. **Organization**: the company they work for.',
          '**Stage**: how far a lead or deal has come, such as New, Contacted or Qualified.',
          '**Source** and **campaign**: how someone found you.',
        ],
      },
      {
        id: 'normal-day',
        title: 'A normal day',
        steps: [
          'Open **Dashboard** and look at **Follow up next**.',
          'Open a lead, then call, email or message the person.',
          'Write a note, move the lead to its next stage and choose when to follow up.',
          'When there is a real sale in it, press **Create deal**.',
        ],
        open: { href: '/dashboard', label: 'Open the dashboard' },
      },
      {
        id: 'finding-help',
        title: 'Finding help on a screen',
        points: [
          'The **?** beside a page title opens the part of this guide about that page.',
          'Point at a button that has only an icon to see its name. The small **?** beside a heading explains it. On a phone, tap it.',
        ],
      },
      {
        id: 'missing',
        title: 'Why something in this guide may be missing',
        text: 'Your role decides what you see. Parts that need a permission say so below. Ask an admin if you need more access.',
      },
      {
        id: 'signing-in',
        title: 'Logging in and forgotten passwords',
        points: [
          'An admin invites you with a link. It works for seven days, and you choose your own password.',
          'Forgot it? Press **Forgot your password?** on the login page. The link you get works for one hour. If your workspace has no mail server, an admin is told and sends you a link.',
          'After ten failed tries you have to wait 15 minutes.',
          'Normally you have to log in again after seven days, also if you use the CRM every day.',
          'To log out, click your name at the bottom left.',
        ],
      },
      {
        id: 'who-sees-what',
        title: 'Who sees which records',
        points: [
          'With the permission "See every lead, deal and related record" you see every lead, deal, contact and task. Managers and admins have it.',
          'Everyone else sees the leads and deals assigned to them, and what belongs to those.',
          'If your lead is assigned to someone else, it disappears from your lists.',
          'Private notes, email drafts and mailboxes stay with their owner, whatever the role.',
        ],
      },
      {
        id: 'by-itself',
        title: 'What happens by itself, and what does not',
        points: [
          'Leads arrive from forms, ads, WhatsApp, calls and email. Emails, messages and calls are added to the right lead.',
          'Reminders, the activity list and the figures keep themselves up to date.',
          'A lead never changes its stage by itself, not even after you send an email. You move it, or an automation does.',
          'WhatsApp messages are sent only by a person. Emails are sent by a person, or by an automation that someone turned on.',
        ],
      },
      {
        id: 'message-changed',
        title: '"Someone else changed this lead"',
        text: 'A colleague saved it while you had it open. Reload the page and make your change again. This way nobody overwrites the work of someone else.',
      },
    ],
  },
  {
    id: 'search',
    title: 'Search',
    group: 'Getting started',
    intro: 'One box finds records, screens, settings, actions and help.',
    articles: [
      {
        id: 'search-everything',
        title: 'Search for anything',
        steps: [
          'Press **Ctrl K** (on a Mac: **⌘ K**), or click **Search** at the top left.',
          'Type a name, an email address, or what you want to do, such as "currency", "dark" or "import".',
          'Choose with the arrow keys and press **Enter**.',
        ],
        points: [
          'Leads, deals, contacts, organizations and tasks need at least two letters.',
          'You only find records that you may see.',
        ],
      },
      {
        id: 'search-list',
        title: 'Search in one list',
        text: 'Leads, deals, contacts, organizations, tasks and email also have their own search box above the list. It works together with the filter.',
      },
    ],
  },
  {
    id: 'ai',
    title: 'AI assistant',
    group: 'Getting started',
    intro:
      'Ask questions instead of looking through pages, and let the AI prepare texts and changes. It is there when an admin has set it up.',
    articles: [
      {
        id: 'ai-ask',
        title: 'Ask a question',
        permission: 'ai.use',
        steps: [
          'Press **Ask the assistant** below **Search**.',
          'Ask in your own words, such as "Which of my leads have had no contact for a week?"',
          'Click a name in the answer to open that record.',
        ],
        points: [
          'On the page of a lead, deal, contact or organization you can say "this lead" or "them".',
          'It sees only the records that you may see.',
          'A chat is forgotten one hour after its first question. **New chat** starts again at once, and **Stop** ends an answer.',
        ],
        tip: 'The AI can be wrong. Check what matters on the record itself.',
      },
      {
        id: 'ai-changes',
        title: 'Let it prepare a change',
        permission: 'ai.use',
        text: 'Ask it to add a task or note, change a field, assign a record or move a stage. It shows exactly what will change. Nothing happens until you press **Confirm**, within 10 minutes.',
        points: ['It cannot send messages, delete, merge, export, or change settings and users.'],
      },
      {
        id: 'ai-draft',
        title: 'Draft an email or WhatsApp message',
        permission: 'ai.use',
        steps: [
          'Start a new email or a reply, or open **Messages** on a lead.',
          'Press **Draft with AI**. If you like, say what the message should do.',
          'Press **Write draft**. The text appears in the normal message box.',
          'Read it and change what you want. Fill in anything between [brackets].',
          'Press **Send email** or **Send** yourself. The AI never sends anything.',
        ],
        tip: 'If a draft replaced your own text, press **Undo** to get it back.',
      },
      {
        id: 'ai-record',
        title: 'On a lead or deal',
        permission: 'ai.use',
        points: [
          '**Summarise**: where things stand and what to do next.',
          '**Judge enquiry**: labels a lead as hot, normal, low or spam and says why. Nothing is moved or hidden. You can filter leads by **AI label**.',
          '**Find details**: looks in their messages for the company, job title, deal value and your custom fields. You choose what is saved.',
        ],
      },
      {
        id: 'ai-day',
        title: 'Your day',
        permission: 'ai.use',
        text: 'The dashboard starts with a short plan from your follow-ups, tasks, hot leads and deals. It is made once a day. Press the round arrow for a new one.',
        open: { href: '/dashboard', label: 'Open the dashboard' },
      },
      {
        id: 'ai-automation',
        title: 'Automations in your own words',
        permission: 'automations.manage',
        text: 'On a new automation, write what should happen under **Describe it** and press **Fill in the form**. Check the result, save it and turn it on yourself.',
        open: { href: '/automations/new', label: 'New automation' },
      },
      {
        id: 'ai-problems',
        title: 'When the AI does not work',
        points: [
          'A red bar at the top says what is wrong, for example that the key expired or the credit ran out. Everything else in the CRM works as usual.',
          'If it says to tell an admin, only an admin can solve it.',
          '"Very busy" or "could not be reached" passes by itself. Try again in a few minutes.',
        ],
      },
      {
        id: 'ai-settings',
        title: 'Set up the AI, its limit and its costs',
        permission: 'settings.manage',
        steps: [
          'Check that your company agrees to send customer data to Anthropic, the company behind Claude.',
          'Create an API key in the Anthropic Console and add credit there.',
          'Put the key in the server settings as ANTHROPIC_API_KEY and restart the CRM. Never send it by email or chat.',
          'Open **AI assistant** in Settings and press **Check connection**.',
        ],
        points: [
          '**Use the AI assistant**: turn it off to hide every AI button and stop all requests.',
          '**Monthly limit in US dollars**: the AI stops for everyone when it is reached. Admins are told at 80%.',
          '**Read emails and WhatsApp messages**: turn it off to keep the text of conversations inside the CRM. Drafts and summaries are then less exact.',
          '**Used this month** shows the cost by use and by person. The bill from Anthropic is what counts.',
          '**Label new leads by itself**: off at first. Try **Judge enquiry** on some real leads before you turn it on.',
        ],
        open: { href: '/settings/ai', label: 'Open AI settings' },
      },
    ],
  },
  {
    id: 'appearance',
    title: 'Colors and dark mode',
    group: 'Getting started',
    intro: 'Make the CRM look the way you like. Only you see the change, on every device you use.',
    articles: [
      {
        id: 'theme',
        title: 'Light or dark',
        text: 'Choose **Light**, **Dark** or **Match device**. The last one follows your computer or phone.',
        open: { href: '/settings/appearance', label: 'Open appearance' },
      },
      {
        id: 'small-menu',
        title: 'A smaller menu',
        text: 'Press the button beside the name of your workspace to show only icons in the menu, and again to bring the names back. Point at an icon to read its name. This browser remembers your choice. On a phone the menu always has its names.',
      },
      {
        id: 'colors',
        title: 'Primary, secondary and tertiary color',
        points: [
          '**Primary** colors buttons, switches and links.',
          '**Secondary** colors what is selected: the menu, rows and views.',
          '**Tertiary** colors counts, unread marks and bars in reports.',
          'Choose a color, or **Any color** for your own. If a color would be hard to read, a slightly darker or lighter one is used.',
        ],
        tip: 'Stages, tags, warnings and the dashboard chart keep their colors, because those have a meaning.',
      },
      {
        id: 'black-white',
        title: 'Black and white',
        text: 'Each color has its own **Black and white** switch. Turn it off again and your color comes back. **All black and white** does it for all three at once.',
      },
      {
        id: 'reset-look',
        title: 'Back to the start',
        text: '**Reset to blue** brings back the standard look.',
      },
    ],
  },
  {
    id: 'dashboard',
    title: 'Dashboard',
    group: 'Results',
    intro: 'The state of sales for a period you choose.',
    articles: [
      {
        id: 'period',
        title: 'Choose the period and person',
        text: 'Pick a period at the top right, or your own dates. People who see every record can also choose one salesperson. Everyone else sees their own figures. The small percentage compares with the period before.',
        open: { href: '/dashboard', label: 'Open the dashboard' },
      },
      {
        id: 'figures',
        title: 'What the figures mean',
        points: [
          '**New leads**: enquiries that arrived in the period.',
          '**Contacted**, **Qualified** and **Site visits and meetings**: leads that first got that far in the period, whenever they arrived.',
          '**Won** and **Lost**: leads closed in the period that are still closed that way.',
          '**Won revenue**: won deals, and won leads that have no deal. Nothing is counted twice.',
          '**Open pipeline**: the value of all open deals today.',
          '**Leads that qualify** and **Leads that are won**: of the leads that arrived in the period, the share that got there so far.',
          '**Need a follow-up**: open leads whose follow-up is today or earlier.',
        ],
        tip: 'Archived records are not counted. Amounts in other currencies are named, but not added up.',
      },
      {
        id: 'dashboard-links',
        title: 'From a figure to the leads',
        text: 'Click a stage in **Leads by stage** to see those leads, or a name in **Follow up next** to open the lead. **Show table** turns the chart into numbers. **Leads by source**, **Campaign quality** and **Sales team** compare where leads came from and who works on them. The last one needs the permission for team reports.',
      },
      {
        id: 'dashboard-delay',
        title: 'Why a figure is a little behind',
        text: 'Your own changes count at once. A change by a colleague can take up to 15 seconds.',
      },
    ],
  },
  {
    id: 'leads',
    title: 'Leads',
    group: 'Selling',
    intro: 'Everyone who may become a customer.',
    articles: [
      {
        id: 'add-lead',
        title: 'Add a lead',
        steps: [
          'Press **New lead**.',
          'Fill in the name and whatever else you know. Only the name is required.',
          'Press **Add lead**.',
        ],
        points: [
          'If the email or phone number is already known, you see the existing lead first. Open it, or add a separate one.',
          'Leads also arrive by themselves from website forms, Google Ads, Meta, WhatsApp, calls and email.',
        ],
        permission: 'records.write',
        open: { href: '/leads?new=1', label: 'Add a lead' },
      },
      {
        id: 'who-gets-lead',
        title: 'Who a new lead is assigned to',
        points: [
          'Added by hand: you, unless you may assign and choose someone else.',
          'From an imported file: the person named in the file, or else whoever imports it.',
          'From a form made here: the person chosen under **Assign new leads to**.',
          'From an email: the owner of the mailbox it came to. From the mailbox the team shares: nobody.',
          'From the website forms API, Google Ads, Meta, WhatsApp or a call: nobody. Managers and admins are notified.',
        ],
        tip: 'To share new leads out by itself, make an automation with **Lead created** and **Assign the lead**. It can take turns between people.',
      },
      {
        id: 'assign-lead',
        title: 'Assign a lead to someone',
        text: 'Press **Edit** on the lead and choose under **Assigned to**, or tick several in the list and use **Assign to…**. The person is notified.',
        permission: 'records.assign',
      },
      {
        id: 'who-handles',
        title: 'See who handles a lead, and who changed it last',
        text: 'On the lead, **Assigned to** is the person handling it. **Last update** is the last person who did something there, such as an edit, a note, a call or an email, and when. **Activity** has the whole history.',
      },
      {
        id: 'layouts',
        title: 'List, board and groups',
        points: [
          '**List**: a table. Click a heading to sort.',
          '**Board**: a column for each stage. Drag a card to move the lead. A column shows up to 50 cards. Filter the board to find the others.',
          '**Groups**: the table in groups, by stage, person, source or campaign.',
        ],
        tip: 'Without a mouse: move to a card with Tab, press Space, use the arrow keys, and press Space again to drop it.',
      },
      {
        id: 'move-lead',
        title: 'Move a lead to another stage',
        text: 'Drag its card on the board, or choose the stage at the top of the lead.',
        points: [
          'Some stages want certain fields filled in first. The CRM tells you which.',
          'An admin can also limit which stage may follow which.',
          'For a lost lead you give the reason. Reasons are counted in the closed lost report.',
          'The time and the person are kept in **Activity**.',
        ],
        permission: 'records.write',
      },
      {
        id: 'filter',
        title: 'Filter a list',
        steps: [
          'Press **Filter** and add a condition: a field, how to compare it, and a value.',
          'Add more, and choose whether all of them or any of them must be true. **Add group** combines both.',
          'Press **Apply filter**. **Clear** removes it.',
        ],
        points: ['Choose **is empty** to find what is missing, such as leads without a phone number.'],
        tip: 'The address of the page includes your filter, so you can bookmark it or send it to a colleague.',
      },
      {
        id: 'columns',
        title: 'Choose the columns',
        text: 'Press **Columns** to show, hide and reorder them. For leads, your custom fields are there too.',
      },
      {
        id: 'views',
        title: 'Save a view',
        steps: [
          'Set the filter, sorting, columns and layout as you like them.',
          'Press **Views**, then **Save as new view**, and name it.',
        ],
        points: [
          '**Pin above the list** keeps it one click away.',
          '**Share with everyone** needs a permission that managers and admins have.',
          'To change your view, open it, adjust the list and choose **Update with current settings** in the same menu. **Delete view** is there too. Only the person who saved a view can do this.',
          '**All records** brings back the plain list.',
        ],
      },
      {
        id: 'bulk',
        title: 'Change many leads at once',
        steps: [
          'Tick the leads in the list.',
          'Choose **Assign to…**, **Move to…**, **Edit fields** or **Archive** in the bar that appears.',
        ],
        points: [
          'If some cannot be changed, the others still are, and you are told why.',
          'Assigning and archiving need their own permissions.',
        ],
        permission: 'records.write',
      },
      {
        id: 'lead-page',
        title: 'What is on a lead',
        points: [
          '**Details**: the facts, the assigned person, value, follow-up and your custom fields.',
          '**Where they came from**: source, campaign, and the first and latest visit to your website with its advertising data.',
          'The tabs hold activity, emails, messages, notes, tasks, calls, comments, attachments and conversions.',
          '**Tags** are words of your own, such as "trade fair". Separate them with commas in **Edit**, and filter by them.',
        ],
      },
      {
        id: 'follow-up',
        title: 'Plan a follow-up',
        text: 'Press **Edit** and fill in **Follow up on**. The assigned person is notified at that time, and the dashboard lists who is next.',
      },
      {
        id: 'create-deal',
        title: 'Turn a lead into a deal',
        steps: [
          'Open the lead and press **Create deal**.',
          'Check the name, value and expected close.',
          'Press **Create deal**.',
        ],
        points: [
          'The contact and organization are found or added for you.',
          'The lead stays, and the deal shows its history.',
        ],
        permission: 'records.write',
      },
      {
        id: 'archive',
        title: 'Archive or delete',
        points: [
          '**Archive** takes a lead out of lists and figures but keeps everything. Find it with **Show archived leads** in the menu with the three dots, and restore it any time. An archived lead cannot be changed.',
          '**Delete** removes it with its notes, tasks and history for good. By default only admins can.',
          'Deals, contacts and organizations work the same way.',
        ],
      },
      {
        id: 'export',
        title: 'Export leads',
        text: 'Open the menu with the three dots and choose **Export as CSV** or **Export as Excel**. The file holds the leads that match your search and filter.',
        permission: 'records.export',
      },
    ],
  },
  {
    id: 'import',
    title: 'Import leads',
    group: 'Selling',
    intro: 'Bring a list from a file into the CRM.',
    articles: [
      {
        id: 'import-file',
        title: 'Import a file',
        steps: [
          'Go to **Leads**, open the menu with the three dots and choose **Import leads**.',
          'Choose a CSV or Excel file. Its first row must hold the names of the columns.',
          'Check which field each column goes into. The first values help you. A column for the name is required.',
          'Choose what happens when a lead with the same email or phone exists.',
          'Press **Import** at the bottom. You can leave the page while it runs.',
        ],
        points: [
          '**Skip the row** changes nothing. **Fill in blanks on the existing lead** adds what is missing and overwrites nothing. **Add it anyway and mark it for review** adds a second lead to **Review duplicates**.',
          'Stages, people, sources and campaigns are found by their name.',
          'A file can be 10 MB, with 10,000 rows and 100 columns.',
          'Rows with a problem are listed with the reason. The others are still imported.',
        ],
        permission: 'records.import',
        open: { href: '/leads/import', label: 'Import leads' },
      },
    ],
  },
  {
    id: 'duplicates',
    title: 'Duplicates',
    group: 'Selling',
    intro: 'The CRM notices when two leads may be the same person. It never merges them by itself.',
    articles: [
      {
        id: 'review-duplicates',
        title: 'Review possible duplicates',
        steps: [
          'Go to **Leads**, open the menu with the three dots and choose **Review duplicates**.',
          'Compare the two leads.',
          'Choose **Different people**, or **Same person, keep the older lead**.',
        ],
        points: [
          'Two leads are listed when they share an email address or phone number.',
          'Keeping the older lead fills its blanks from the newer one and archives the newer one. This needs the permission to archive.',
        ],
        open: { href: '/leads/duplicates', label: 'Review duplicates' },
      },
    ],
  },
  {
    id: 'deals',
    title: 'Deals',
    group: 'Selling',
    intro: 'Sales in progress, what they are worth and when they may close.',
    articles: [
      {
        id: 'add-deal',
        title: 'Add a deal',
        text: 'The best way is **Create deal** on a lead, because the deal then knows where the customer came from. **New deal** adds one without a lead.',
        permission: 'records.write',
        open: { href: '/deals?new=1', label: 'Add a deal' },
      },
      {
        id: 'work-deal',
        title: 'Work on a deal',
        points: [
          'Move it on the **Board** or with the stage at the top of the deal.',
          'Each stage has its **probability**. Moving the deal sets it, and you can change it with **Edit**.',
          'For a lost deal you give the reason.',
          'Notes, tasks, calls, emails, comments and files work as on a lead.',
          'Search, filters, columns, views and export work as in the list of leads. Only leads have groups and changes to many at once.',
        ],
      },
    ],
  },
  {
    id: 'contacts',
    title: 'Contacts and organizations',
    group: 'Selling',
    intro: 'Your address book, tied to leads and deals.',
    articles: [
      {
        id: 'add-contact',
        title: 'Add a contact or organization',
        text: 'Press **New contact** or **New organization**. **Filter** works as in the list of leads, and **Show archived** shows the archived ones. They are also added when you create a deal from a lead.',
        permission: 'records.write',
        open: { href: '/contacts?new=1', label: 'Add a contact' },
      },
      {
        id: 'contact-page',
        title: 'What is on their page',
        text: 'The details, and every lead and deal with this person or company that you may see. A company also lists its people. The tabs keep notes, calls, emails and files, as on a lead. An organization has only notes and files.',
      },
      {
        id: 'delete-contact',
        title: 'If you delete one',
        text: 'Linked leads and deals are kept, but lose the link. Archiving keeps the link.',
      },
    ],
  },
  {
    id: 'tasks',
    title: 'Tasks',
    group: 'Selling',
    intro: 'Things to do, for yourself or a colleague.',
    articles: [
      {
        id: 'add-task',
        title: 'Add a task',
        steps: [
          'Press **New task** here, or in the **Tasks** tab of a lead or deal to link it to that record.',
          'Give it a title, a due time, a priority and the person who should do it.',
          'Choose a **Reminder** if you want a notification before it is due.',
        ],
        points: ['Giving a task to someone else needs the permission to assign.'],
        permission: 'records.write',
        open: { href: '/tasks?new=1', label: 'Add a task' },
      },
      {
        id: 'finish-task',
        title: 'Finish a task',
        text: 'Tick the box in front of it. Click the title to change it. **Delete task** is there too. It works for tasks you added, or if your role may delete records.',
      },
      {
        id: 'task-lists',
        title: 'My tasks, team tasks and overdue',
        text: 'Switch at the top of the list, and narrow it by status or priority. People who see every record can also choose a person. The assigned person is notified when a task becomes overdue.',
      },
    ],
  },
  {
    id: 'history',
    title: 'Notes, comments, calls and files',
    group: 'Selling',
    intro: 'The tabs on a lead or deal keep the whole story together.',
    articles: [
      { id: 'activity', title: 'Activity', text: 'Everything that happened, newest first. It is written for you.' },
      {
        id: 'notes',
        title: 'Notes',
        text: 'What you want to remember about this person. Write one and press **Add note**. Tick **Only visible to me** to keep it from everyone else, also from admins. Only you can change or delete your notes.',
      },
      {
        id: 'comments',
        title: 'Comments and mentions',
        text: 'Talk with your team. Type **@** and choose a name to notify that person. Customers never see comments. You can delete your own.',
      },
      {
        id: 'calls',
        title: 'Calls',
        points: [
          '**Call** rings your own phone first and then connects the customer. It needs Twilio and your number in **Your profile**.',
          '**Log a call** writes down a call you made another way.',
          'If recording is on, you can play a recording here.',
        ],
      },
      {
        id: 'files',
        title: 'Attachments',
        text: 'Attach files of up to 20 MB each. Whoever may open the record can download them. Only the person who added a file, or someone who may delete records, can delete it.',
      },
    ],
  },
  {
    id: 'email',
    title: 'Email',
    group: 'Talking to people',
    intro: 'Read and write email from your own Gmail address, beside the lead.',
    articles: [
      {
        id: 'connect-gmail',
        title: 'Connect your mailbox',
        steps: [
          'Go to **Settings**, **Integrations**, **Gmail**.',
          'Press **Connect** and allow access on the page from Google.',
        ],
        points: [
          'The CRM never sees your Google password.',
          'If there is no **Connect** button, the Google app is not set up on the server yet. Ask your administrator.',
        ],
        open: { href: '/settings/integrations/gmail', label: 'Open Gmail settings' },
      },
      {
        id: 'team-mailbox',
        title: 'Share one mailbox with the team',
        steps: [
          'Connect the mailbox of the company, such as the address customers write to.',
          'On the same page, turn on **Let the team use this mailbox**.',
        ],
        points: [
          'Everyone can then send from that address with their own login. The customer sees the name of the person who wrote.',
          'The team sees email that belongs to a lead or deal they can open. Other mail in it stays with the person who connected it, also a conversation that began before the lead existed.',
          'Read and unread are the same for everyone. Drafts stay with their writer.',
          'Turn on **Create leads from incoming email** in **Settings**, **General**. Someone new who writes then becomes a lead with nobody assigned, and the team sees it. While that is off, only the person who connected the mailbox sees their email.',
          'Only one mailbox can be shared. Whoever connected their own mailbox sends new email from that one.',
        ],
        permission: 'connectors.manage',
        open: { href: '/settings/integrations/gmail', label: 'Open Gmail settings' },
      },
      {
        id: 'disconnect-mailbox',
        title: 'Disconnect your mailbox',
        steps: [
          'Go to **Settings**, **Integrations**, **Gmail** and press **Disconnect**.',
          'Read how many emails will be removed, and confirm.',
        ],
        points: [
          'Every email of that mailbox leaves the CRM for everyone: from the inbox, leads, deals, contacts, timelines and notifications, with attachments, drafts and email that is waiting to be sent. This cannot be undone.',
          'Nothing is deleted in Gmail. Leads and contacts stay, also those that an email created.',
          'If you connect again, the CRM reads the last 30 days of email from Gmail.',
          'If the mailbox was disconnected earlier and its emails are still here, press **Remove its emails**.',
          'When an admin turns off the account of a colleague, the emails on your leads stay.',
        ],
        open: { href: '/settings/integrations/gmail', label: 'Open Gmail settings' },
      },
      {
        id: 'write-email',
        title: 'Write, reply and save drafts',
        text: 'Press **New email**, or reply in a conversation. **Attach a file** adds files, and **Save draft** keeps it for later under **Drafts**.',
        open: { href: '/email?new=1', label: 'Write an email' },
      },
      {
        id: 'read-email',
        title: 'Find your way in the mailbox',
        points: [
          '**Inbox**, **Sent** and **Drafts** are at the top. **Unread only** and the search box narrow the list.',
          'Opening a conversation marks it as read. **Mark as unread** keeps it for later.',
          'An email shows **Sending** until Gmail has taken it. If it could not be sent, you are notified and see why.',
        ],
      },
      {
        id: 'email-private',
        title: 'Who can read your email',
        text: 'Only you see your mailbox here, unless you share it with the team. An email with a lead or deal can also be read by everyone who may open that lead or deal. Your drafts stay yours.',
      },

      {
        id: 'email-link',
        title: 'Which lead an email belongs to',
        text: 'Mail with the address of a lead is shown on that lead. If the workspace allows it, someone new who writes to you becomes a lead assigned to you.',
      },
      {
        id: 'email-safe',
        title: 'Pictures in emails',
        text: 'Pictures from the internet are not loaded, so the sender cannot see that you opened the mail. **Show plain text** shows only the words.',
      },
    ],
  },
  {
    id: 'messages',
    title: 'WhatsApp messages',
    group: 'Talking to people',
    intro: 'Chat with leads from the number of your business.',
    articles: [
      {
        id: 'write-message',
        title: 'Write a message',
        text: 'Choose a conversation, or use the **Messages** tab on a lead. **Reply** marks conversations that wait for an answer.',
        open: { href: '/messages', label: 'Open messages' },
      },
      {
        id: 'templates',
        title: 'Why it asks for a template',
        text: "WhatsApp allows free text only within 24 hours of the person's last message. After that you send a template that Meta has approved. Press **Template**, choose one and fill in its gaps.",
      },
      {
        id: 'message-limits',
        title: 'Good to know',
        points: [
          'A message from an unknown number becomes a new lead.',
          'Photos, voice messages and files are mentioned here. Open WhatsApp to see them.',
          'The lead needs a phone number before you can write to it.',
          'If a message was not delivered, you are notified.',
        ],
      },
    ],
  },
  {
    id: 'notifications',
    title: 'Notifications and activity',
    group: 'Talking to people',
    intro: 'News that concerns you.',
    articles: [
      {
        id: 'for-you',
        title: 'For you',
        text: 'You hear about leads, deals and tasks assigned to you, reminders, mentions, new email and messages, missed calls, emails and messages that could not be delivered, and reports that are ready. Automations can notify you too. Managers and admins also hear about a new lead that still has nobody assigned a minute after it arrived. The number in the menu counts what you have not read. **Mark all as read** clears it.',
        open: { href: '/notifications', label: 'Open notifications' },
      },
      { id: 'recent', title: 'Recent activity', text: 'The latest changes on all records you may see.' },
    ],
  },
  {
    id: 'reports',
    title: 'Reports',
    group: 'Results',
    intro: 'Compare sources, campaigns and people over a period.',
    articles: [
      {
        id: 'which-reports',
        title: 'The reports',
        points: Object.values(REPORTS).map((title) => `**${title}**`),
        tip: 'Reports about the team and about conversions need extra permissions.',
        open: { href: '/reports', label: 'Open reports' },
      },
      {
        id: 'export-report',
        title: 'Download a report',
        text: 'Press **CSV** or **Excel**. You get the period and person you see. Choose them at the top right, as on the dashboard.',
        permission: 'records.export',
      },
      {
        id: 'report-reminder',
        title: 'Be told when a report is ready',
        text: 'Choose **Notify me daily**, weekly or monthly. You get a notification at 8:00 in the time zone of the workspace.',
      },
    ],
  },
  {
    id: 'automations',
    title: 'Automations',
    group: 'Setting up',
    intro: 'When something happens, the CRM does the routine work.',
    articles: [
      {
        id: 'build-automation',
        title: 'Build an automation',
        steps: [
          'Press **New automation** and name it.',
          'Under **When**, choose what starts it.',
          'Under **Only for leads where**, narrow it down. Leave it empty for every lead.',
          'Under **Do this**, add the steps in order.',
          'Turn it **On** at the top and press **Save automation**.',
        ],
        points: [
          '**On a schedule** runs every hour, every day, every weekday or every Monday, once for each lead that matches.',
          '**Only if** splits the steps: some for leads that match, others for the rest. **Wait** pauses before the next step.',
          '**Assign the lead** can give it always to the same person or take turns between several.',
        ],
        tip: 'Example: when a lead is created and its source is Google Ads, assign it to someone and create a task to call within two hours.',
        permission: 'automations.manage',
        open: { href: '/automations/new', label: 'New automation' },
      },
      {
        id: 'automation-rights',
        title: 'Who can build one',
        text: 'You need to see every lead and be able to change records, because an automation does both. Steps that assign leads or call a webhook also need the permission to assign or to export.',
        permission: 'automations.manage',
      },
      {
        id: 'placeholders',
        title: 'Put the name of the lead in a text',
        points: [
          '{{lead.fullName}}, {{lead.company}}, {{lead.email}} and {{lead.phone}} become the details of the lead.',
          '{{owner.name}} becomes the name of the assigned person.',
        ],
      },
      { id: 'triggers', title: 'What can start one', points: Object.values(TRIGGERS).map((t) => `**${t}**`) },
      { id: 'steps', title: 'What it can do', points: Object.values(STEP_LABEL).map((t) => `**${t}**`) },
      {
        id: 'automation-runs',
        title: 'See what it did',
        text: 'Open the automation. Each run shows its steps and what went wrong. A step that fails is tried again by itself, five times in all. After that, **Try again from this step** continues without repeating what was done.',
      },
      {
        id: 'automation-email',
        title: 'Automatic email',
        text: 'Mail leaves from the mailbox of the person the lead is assigned to, and only if they allowed it in **Your profile**. One automation writes to the same lead at most once in 24 hours.',
      },
      {
        id: 'automation-edit',
        title: 'Turning off and editing',
        text: 'Turning it off also ends runs that are waiting. Editing does not change runs that have started. **Delete** removes it with its run history.',
      },
    ],
  },
  {
    id: 'profile',
    title: 'Your profile',
    group: 'Getting started',
    intro: 'Settings that are only about you.',
    articles: [
      {
        id: 'your-phone',
        title: 'Your phone number',
        text: 'It rings first when you start a call from the CRM. Customers do not see it.',
        open: { href: '/settings/profile', label: 'Open your profile' },
      },
      {
        id: 'allow-automatic',
        title: 'Automatic email',
        text: 'Turn this on to let automations write from your mailbox, only to leads assigned to you. It is off until you choose it.',
      },
      {
        id: 'change-password',
        title: 'Change your password',
        text: 'Use at least 12 characters. Other devices are logged out. Press the eye beside a password to see what you typed, and again to hide it.',
      },
    ],
  },
  {
    id: 'general',
    title: 'Workspace settings',
    group: 'Setting up',
    intro: 'The basics that count for everyone.',
    articles: [
      {
        id: 'workspace-basics',
        title: 'Name, currency, country and time zone',
        points: [
          '**Currency** is used for new records and totals. Existing amounts are not converted.',
          '**Country** decides how phone numbers without a country code are read.',
          '**Time zone** decides when a day starts in figures and reports.',
        ],
        permission: 'settings.manage',
        open: { href: '/settings/general', label: 'Open general settings' },
      },
      {
        id: 'leads-from-email',
        title: 'Create leads from incoming email',
        text: 'When someone new writes to a connected mailbox, they are added as a lead, assigned to the owner of that mailbox, or to nobody if the team shares it. Automatic replies and people who are already a lead are left out.',
        permission: 'settings.manage',
      },
    ],
  },
  {
    id: 'users',
    title: 'Users and teams',
    group: 'Setting up',
    intro: 'Who works with the CRM.',
    articles: [
      {
        id: 'invite',
        title: 'Invite someone',
        steps: [
          'Press **Invite user** and fill in the name, email and role.',
          'Copy the link and send it to them privately. It is shown once and works for seven days.',
        ],
        permission: 'users.manage',
        open: { href: '/settings/users', label: 'Open users and teams' },
      },
      {
        id: 'user-links',
        title: 'New invitation or forgotten password',
        text: 'Open the person and press **Create a new invitation link** or **Create a password reset link**. Send it to them privately. Whoever opens the link sets the password.',
        permission: 'users.manage',
      },
      {
        id: 'change-role',
        title: 'Change what someone may do',
        text: 'Open the person, choose another role and press **Save user**. Their email address cannot be changed. You cannot change your own access. Another admin does that.',
        permission: 'users.manage',
      },

      {
        id: 'disable-user',
        title: 'When someone leaves',
        text: 'Open the person and press **Disable user**. They are logged out everywhere at once. Their records stay assigned to them until you give them to someone else. **Allow sign-in** lets them back in.',
        permission: 'users.manage',
      },
      {
        id: 'teams',
        title: 'Teams',
        text: 'Group people who work together. **Leads the team** marks who leads it. A team does not change what its members may see. Roles do that.',
        permission: 'users.manage',
      },
    ],
  },
  {
    id: 'roles',
    title: 'Roles and permissions',
    group: 'Setting up',
    intro: 'A role is a set of permissions. Every user has one.',
    articles: [
      {
        id: 'standard-roles',
        title: 'The standard roles',
        points: DEFAULT_ROLES.map((r) => `**${r.name}**: ${r.description}.`),
        open: { href: '/settings/roles', label: 'Open roles' },
        permission: 'roles.manage',
      },
      { id: 'all-permissions', title: 'All permissions', points: Object.values(PERMISSIONS).map((p) => `${p}.`) },
      {
        id: 'own-role',
        title: 'Make your own role',
        text: 'Press **New role**, name it and tick what it may do. A change counts from the next click of everyone with that role. Nobody can give away more access than they have. The Admin role always has every permission. A role you made can be deleted once nobody has it.',
        permission: 'roles.manage',
      },
    ],
  },
  {
    id: 'pipelines',
    title: 'Pipelines and stages',
    group: 'Setting up',
    intro: 'The columns on the boards for leads and deals.',
    articles: [
      {
        id: 'edit-stages',
        title: 'Add, change and reorder stages',
        text: 'Use the arrows to reorder and the pencil to edit. A stage that still holds records cannot be deleted. Turn off **In use** instead: it then takes no new records. **New records start here** marks the first stage.',
        permission: 'settings.manage',
        open: { href: '/settings/pipelines', label: 'Open pipelines' },
      },
      {
        id: 'stage-meaning',
        title: 'What the meaning of a stage does',
        points: [
          '**Open**: still being worked on.',
          '**Qualified**: a real chance. Reaching it can be reported to Google Ads.',
          '**Not qualified**: never the right lead, such as spam, a wrong number or another service. It can be reported too, with the value 0.',
          '**Won**: a sale. It can be reported too.',
          '**Lost**: the end without a sale. It asks for a reason.',
          'Stages for deals have no **Qualified** or **Not qualified**, but a probability.',
        ],
        tip: 'Under **Counted on the dashboard as** you choose which stage counts as contacted, and which as a site visit or meeting.',
      },
      {
        id: 'stage-rules',
        title: 'Fields that must be filled in first',
        text: 'Tick them under **Must be filled in first**. A lead cannot enter the stage without them.',
        permission: 'settings.manage',
      },
      {
        id: 'stage-order',
        title: 'Which stage may come next',
        text: 'Tick them under **Next stages allowed**. If none is ticked, a lead can move to any stage. This is for leads only.',
        permission: 'settings.manage',
      },
    ],
  },
  {
    id: 'fields',
    title: 'Custom fields',
    group: 'Setting up',
    intro: 'Keep information that is special to your business.',
    articles: [
      {
        id: 'add-field',
        title: 'Add a field',
        steps: [
          'Press **New field**, name it and choose where it is used: leads, deals, contacts or organizations.',
          'Choose the type. It cannot be changed later.',
          'For a choice from a list, write one choice per line. Then press **Save field**.',
        ],
        points: [
          'A **Required** field must be filled in when a record is added.',
          'To stop using a field, turn off **Show this field**. Its values are kept.',
          'The field appears in the form and on the record. Lead fields are also offered as a column, on lead forms and in imports.',
        ],
        permission: 'settings.manage',
        open: { href: '/settings/fields', label: 'Open custom fields' },
      },
    ],
  },
  {
    id: 'sources',
    title: 'Sources and campaigns',
    group: 'Setting up',
    intro: 'So that reports can say what works.',
    articles: [
      {
        id: 'manage-sources',
        title: 'Sources',
        text: 'Add your own. Turn one off to take it out of the menus. Leads keep it.',
        permission: 'settings.manage',
        open: { href: '/settings/sources', label: 'Open sources' },
      },
      {
        id: 'manage-campaigns',
        title: 'Campaigns',
        text: 'A lead is matched to a campaign by the name or ID in the link the person followed.',
        permission: 'settings.manage',
      },
    ],
  },
  {
    id: 'forms',
    title: 'Lead forms for your website',
    group: 'Setting up',
    intro: 'Each answer becomes a lead, with the campaign it came from.',
    articles: [
      {
        id: 'publish-form',
        title: 'Put a form on your website',
        steps: [
          'Press **New form**, then add, name and order its fields.',
          'List your website under **Websites that may use this form**.',
          'Press **Save form**, then **Publish**.',
          'Copy the **Embed code** and paste it where the form should appear.',
        ],
        tip: 'Put the same script without its form attribute on your other pages. It remembers which ad brought the visitor.',
        permission: 'forms.manage',
        open: { href: '/settings/forms', label: 'Open lead forms' },
      },
      {
        id: 'hidden-values',
        title: 'Hidden values and preview',
        points: [
          'A **Hidden value** is sent with every answer without the visitor seeing it, such as the name of the page.',
          '**Preview** shows the form as visitors will see it.',
        ],
        permission: 'forms.manage',
      },
      {
        id: 'form-options',
        title: 'After someone sends the form',
        text: 'Show a message or go to another page, and choose under **Assign new leads to** who gets them.',
        permission: 'forms.manage',
      },
      {
        id: 'stop-form',
        title: 'Change or stop a form',
        text: 'Saving a published form updates it on your website at once. **Stop accepting answers** takes it out of use, and **Delete form** removes it. The leads it brought in stay.',
        permission: 'forms.manage',
      },

      {
        id: 'forms-api',
        title: 'Connect forms you already have',
        steps: [
          'Open **Website forms API**, press **Create a key**, copy it and save.',
          'Give the key and the API address on that page to whoever runs the server behind your forms.',
          'Press **Send a test event** to see a lead arrive.',
        ],
        points: [
          'One key serves every form. **Create a new key** replaces it: once you save, the old key stops working.',
          'A custom field fills by itself when the form uses the same name. Answers without a field are kept in the description.',
          'Each accepted submission is listed under **Received events**, also if no lead could be made from it. One with a wrong key or in an unreadable format is refused and not listed.',
        ],
        tip: 'The key belongs on the server behind your forms. Never put it in the code of a web page.',
        permission: 'connectors.manage',
        open: { href: '/settings/integrations/website-forms', label: 'Open website forms API' },
      },
    ],
  },
  {
    id: 'integrations',
    title: 'Integrations',
    group: 'Setting up',
    intro: 'Connections to services you already use.',
    articles: [
      {
        id: 'which-services',
        title: 'What each one does',
        points: [
          '**Website forms API**: turn every submission of your own website forms into a lead.',
          '**Gmail**: send and receive email from your own mailbox.',
          '**Google Ads lead forms**: receive answers from lead form ads at once.',
          '**Google Ads conversions**: tell Google which leads qualified or were won.',
          '**Meta lead ads**: receive answers from forms on Facebook and Instagram.',
          '**WhatsApp Business**: chat with leads.',
          '**Phone calls with Twilio**: start calls from a lead and log them.',
        ],
        open: { href: '/settings/integrations', label: 'Open integrations' },
      },
      {
        id: 'set-up-service',
        title: 'Set one up',
        steps: [
          'Open the service and fill in its settings. Each field says where to find the value.',
          'Press **Save settings**, and **Connect** if there is such a button.',
          'If the page shows a webhook address, paste it into the service.',
          'Press **Check now** to test it.',
        ],
        permission: 'connectors.manage',
      },
      {
        id: 'form-answers',
        title: 'Choose where the answers of an ad form go',
        text: 'Open **Meta lead ads** and look under **Lead forms**. Choose a field for each question and press **Save fields**. This counts for new leads. Answers without a field are kept in the description.',
        permission: 'connectors.manage',
      },
      {
        id: 'disconnect-service',
        title: 'Refresh or disconnect',
        points: [
          '**Sync now** fetches new data at once instead of waiting.',
          '**Connect again** renews the access when it has expired.',
          '**Disconnect** erases the access. The records you already have stay, except the emails of a mailbox: those are removed.',
        ],
      },
      {
        id: 'service-states',
        title: 'What the states mean',
        points: [
          '**Not configured**: settings are missing.',
          '**Demo**: a built-in simulator. Nothing reaches the real service.',
          '**Connected**: ready to use.',
          '**Syncing**: fetching new data now.',
          '**Error**: the last check or sync failed. The page says why.',
          '**Disconnected**: access was removed.',
        ],
      },
      {
        id: 'failed-events',
        title: 'When an event failed',
        text: 'Open the integration and look under **Received events**. **Process again** repeats a failed one. **Send a test event** adds an invented person with the tag Test, so you can see that it works.',
        permission: 'connectors.manage',
      },
    ],
  },
  {
    id: 'conversions',
    title: 'Conversion uploads',
    group: 'Results',
    intro: 'Google Ads learns which clicks led to good leads and sales.',
    articles: [
      {
        id: 'how-conversions',
        title: 'How it works',
        text: 'When a lead first becomes qualified or not qualified, or is won, the CRM reports it once. Someone who declined the use of their data for ads is never reported. The settings of **Google Ads conversions** decide what happens when nothing is recorded.',
        permission: 'conversions.view',
        open: { href: '/settings/conversions', label: 'Open conversion uploads' },
      },
      {
        id: 'good-and-bad-leads',
        title: 'Tell Google which leads are good and bad',
        text: 'Move a real chance to **Qualified**, and a lead that was never right to **Not Qualified**. Google Ads gets each under its own conversion action.',
        points: [
          '**Not Qualified**: spam, a wrong number, or another service or area. It is sent with the value 0.',
          '**Closed Lost**: a real prospect who did not buy. This is not reported, because the ad did reach the right person.',
          'Only changes made while Google Ads is connected are reported. What Google has recorded cannot be taken back here.',
        ],
        tip: 'In Google Ads, keep the action for **Not Qualified** on **Secondary**. As Primary, Google would look for more leads like these.',
        permission: 'conversions.view',
      },
      {
        id: 'conversion-states',
        title: 'What the states mean',
        points: [
          '**Pending** and **Processing**: on its way.',
          '**Submitted**: Google has it, but has not confirmed it.',
          '**Succeeded**: Google confirmed it.',
          '**Failed**: Google refused it. Open it to see why and to try again.',
          '**Requires attention**: you have to do something first. The reason says what.',
        ],
      },
      {
        id: 'consent',
        title: 'Recording consent',
        text: 'On a lead, press **Edit** and open **Advertising consent**. Record only what the person told you. After that, open the waiting conversion and press **Send again**.',
      },
    ],
  },
  {
    id: 'audit',
    title: 'Audit log',
    group: 'Setting up',
    intro: 'A record of logins, changes and errors that nobody can edit.',
    articles: [
      {
        id: 'read-audit',
        title: 'See who changed what',
        text: 'Each line says when, who, what and on which record. Choose a kind or a person to narrow it down.',
        points: [
          '**Logins and passwords** also shows failed logins. **Errors** shows what went wrong.',
          'Amounts, dates, statuses, stages and assigned people are shown before and after the change.',
          'For names, email addresses, phone numbers and notes it only says which field changed. The text itself is not copied into the log.',
          'If you may not see every record, you see which fields changed, but not the values.',
          'Entries are removed by themselves after three months. The activity of a lead or deal stays.',
        ],
        permission: 'audit.view',
        open: { href: '/settings/audit', label: 'Open the audit log' },
      },
    ],
  },
];

/** Everything an article says, for searching. */
export const articleText = (a: Article) =>
  [a.title, a.text, ...(a.steps ?? []), ...(a.points ?? []), a.tip].filter(Boolean).join(' ').replaceAll('**', '');
