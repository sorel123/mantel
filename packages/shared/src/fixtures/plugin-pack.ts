/**
 * v4 G, the plugin pack: the manifests of nine small plugins (birthdays, pet care, family poll,
 * sports, school day, house status, habits and plants, question of the day, sky). The server's
 * `apps/server/src/plugins/<id>/manifest.ts` re-exports these, so the copy the display renders in
 * mock mode can never drift from the server's. Sample blocks for each card are below, for the
 * Settings gallery's preview of a plugin that is turned off and for display tests.
 */
import type { PluginBlocksInput, PluginManifest, SetupField } from '../plugins.js';
import { addDays } from '../time.js';

type FieldInput = Omit<SetupField, 'required' | 'advanced' | 'readOnly'> &
  Partial<Pick<SetupField, 'required' | 'advanced' | 'readOnly'>>;
const field = (f: FieldInput): SetupField => ({
  required: false,
  advanced: false,
  readOnly: false,
  ...f,
});

export const birthdaysManifest: PluginManifest = {
  id: 'birthdays',
  name: 'Birthdays and anniversaries',
  description: 'Who has a birthday coming up, how old they turn, and a banner on the day.',
  category: 'info',
  step: null,
  connect: 'fields',
  optional: true,
  docs: 'plugin-pack.md',
  directions: [
    'Add a row for each birthday: the name, the month and day, and the year if you know it (then the card says how old they turn).',
    'Tick Anniversary for an anniversary. Switch to “Type it” to paste a list like Mia 2015-03-14; Grandma 03-02.',
    'Birthdays already on your calendars (Google’s Birthdays calendar, for one) are found by themselves.',
  ],
  fields: [
    field({
      key: 'list',
      label: 'Birthdays',
      type: 'text',
      rows: 'birthdays',
      placeholder: 'Mia 2015-03-14; Grandma 03-02; Mom and Dad anniversary 2010-06-12',
      help: 'With the year, the card says how old they turn.',
      pattern: {
        regex: '^([^;]*\\d{1,2}[-/]\\d{1,2}[^;]*)(;[^;]*\\d{1,2}[-/]\\d{1,2}[^;]*)*;?\\s*$',
        message: 'Write each one as a name and a date, like Mia 2015-03-14; Grandma 03-02',
      },
    }),
    field({
      key: 'fromCalendars',
      label: 'Also find birthdays on the calendars',
      type: 'toggle',
      default: true,
      help: 'Events named “birthday” or “anniversary” on any connected calendar.',
    }),
    field({
      key: 'lookahead',
      label: 'Look ahead (days)',
      type: 'number',
      min: 7,
      max: 366,
      default: 60,
      advanced: true,
    }),
    field({
      key: 'banner',
      label: 'Banner on the morning of a birthday',
      type: 'toggle',
      default: true,
    }),
  ],
  contributes: {
    todayCard: {
      name: 'Birthdays',
      description: 'The next birthdays and anniversaries, with ages.',
      min: [2.5, 1.5],
      comfort: [4, 2.5],
      data: 'card',
    },
    ambientSlot: { id: 'birthdays', order: 4, data: 'ambient' },
    dockChip: { id: 'birthdays', data: 'chip' },
    events: ['plugin.changed', 'plugin.alert'],
  },
};

export const petsManifest: PluginManifest = {
  id: 'pets',
  name: 'Pet care',
  description: '“Has the dog been fed?” One tap marks it with who and when; a nudge if it is late.',
  category: 'info',
  step: null,
  connect: 'fields',
  optional: true,
  docs: 'plugin-pack.md',
  directions: [
    'Add a row for each pet, then its jobs with a time: breakfast 7:30, dinner 5:30 PM, walk.',
    'A job without a time is just “today”. The preview shows the card as you type.',
    'Add the Pet care card to Today. Tap a name on a job to mark it done; everything resets at midnight.',
  ],
  fields: [
    field({
      key: 'pets',
      label: 'Pets and their jobs',
      type: 'text',
      rows: 'pets',
      required: true,
      placeholder:
        'Biscuit: breakfast 7:30, dinner 17:30, walk 18:00; Luna: breakfast 7, meds 20:00',
      help: 'Each pet and its jobs. A job without a time is for any time today.',
      pattern: {
        regex: '^[^:;]+:[^;]+(;\\s*[^:;]+:[^;]+)*;?\\s*$',
        message: 'Write it as Name: job time, job time; Name: job time',
      },
    }),
    field({
      key: 'grace',
      label: 'Late after (minutes)',
      type: 'number',
      min: 10,
      max: 240,
      default: 60,
      help: 'A job turns orange at its time and nudges the wall this long after.',
    }),
    field({
      key: 'nudge',
      label: 'Banner when a job is late',
      type: 'toggle',
      default: true,
    }),
  ],
  contributes: {
    todayCard: {
      name: 'Pet care',
      description: 'Each pet’s jobs today, with who did them.',
      min: [3, 2],
      comfort: [4, 3],
      data: 'card',
    },
    ambientSlot: { id: 'pets', order: 3, data: 'ambient' },
    dockChip: { id: 'pets', data: 'chip', sheet: 'card' },
    events: ['plugin.changed', 'plugin.alert'],
  },
};

export const pollManifest: PluginManifest = {
  id: 'poll',
  name: 'Family poll',
  description:
    '“Pizza or tacos?” Ask on the wall, everyone taps a choice, the winner shows at the end.',
  category: 'info',
  step: null,
  connect: 'fields',
  optional: true,
  docs: 'plugin-pack.md',
  directions: [
    'Add the Family poll card to Today, or tap Poll in the dock.',
    'Type a question with “or” between the choices (Pizza or tacos?) and tap Ask.',
    'Each person taps their pick. The poll closes on its own and shows the winner.',
  ],
  fields: [
    field({
      key: 'closeAfter',
      label: 'Close after (minutes)',
      type: 'number',
      min: 5,
      max: 1440,
      default: 120,
    }),
    field({
      key: 'announce',
      label: 'Banner with the winner',
      type: 'toggle',
      default: true,
    }),
  ],
  contributes: {
    todayCard: {
      name: 'Family poll',
      description: 'The open question with a tap per person, or the last winner.',
      min: [3, 2],
      comfort: [4, 3.5],
      data: 'card',
    },
    ambientSlot: { id: 'poll', order: 4, data: 'ambient' },
    dockChip: {
      id: 'poll',
      data: 'chip',
      sheet: 'card',
      idle: { text: 'Poll', icon: 'vote', tone: 'normal', label: 'Family poll' },
    },
    events: ['plugin.changed', 'plugin.alert'],
  },
};

export const sportsManifest: PluginManifest = {
  id: 'sports',
  name: 'Sports',
  description: 'Your teams: the last result, the next game, and the live score.',
  category: 'info',
  step: null,
  connect: 'fields',
  optional: true,
  docs: 'plugin-pack.md',
  directions: [
    'Add a row for each team: pick the league, then the team.',
    'The card shows each team’s last result from the past week and its next game, and the score while a game is on.',
    'For a kids’ team, paste its schedule link (.ics) from TeamSnap, GameChanger or the league site.',
  ],
  fields: [
    field({
      key: 'teams',
      label: 'Teams',
      type: 'text',
      rows: 'teams',
      placeholder: 'nfl/det; nba/det; mlb/det; nhl/det',
      help: 'Teams ESPN covers: pro leagues, college and the big soccer leagues.',
      pattern: {
        regex: '^\\s*[a-z0-9.-]+/[a-z0-9-]+\\s*(;\\s*[a-z0-9.-]+/[a-z0-9-]+\\s*)*;?\\s*$',
        message: 'Write each as league/team, like nfl/det; nba/lal',
      },
    }),
    field({
      key: 'icsUrl',
      label: 'A team schedule link',
      type: 'url',
      placeholder: 'webcal://…/team-schedule.ics',
      help: 'For teams ESPN does not cover: the subscribe link from TeamSnap, GameChanger or the league.',
      pattern: {
        regex: '^(https?|webcal)://',
        message: 'Paste a link starting with https:// or webcal://',
      },
    }),
    field({
      key: 'icsName',
      label: 'Call that team',
      type: 'text',
      placeholder: 'Mia’s soccer',
      dependsOn: { key: 'icsUrl' },
    }),
    field({
      key: 'show',
      label: 'For each team',
      type: 'select',
      default: 'both',
      options: [
        { value: 'both', label: 'Last result and next game' },
        { value: 'next', label: 'One game: live, today’s final or the next' },
      ],
    }),
    field({
      key: 'finals',
      label: 'Banner when a game ends',
      type: 'toggle',
      default: true,
    }),
  ],
  contributes: {
    todayCard: {
      name: 'Sports',
      description: 'Each team’s last result and next game, and live scores.',
      min: [3, 1.5],
      comfort: [4, 2.5],
      data: 'card',
    },
    ambientSlot: { id: 'sports', order: 4, data: 'ambient' },
    dockChip: { id: 'sports', data: 'chip', sheet: 'card' },
    events: ['plugin.changed', 'plugin.alert'],
  },
};

export const schoolManifest: PluginManifest = {
  id: 'school',
  name: 'School day',
  description: 'Today’s lunch, A day or B day, and no-school days, the evening before.',
  category: 'info',
  step: null,
  connect: 'fields',
  optional: true,
  docs: 'plugin-pack.md',
  directions: [
    'Paste the lunch menu link if your district has one (Nutrislice and most menu sites offer a calendar subscription), or type a weekly menu.',
    'For a rotating schedule, list the day names (A, B) and the date of a recent first day.',
    'List the no-school days, or paste the school calendar link and Mantel finds “No school” days on it.',
  ],
  fields: [
    field({
      key: 'menuUrl',
      label: 'Lunch menu link',
      type: 'url',
      placeholder: 'webcal://…/menu.ics',
      help: 'A calendar link with one entry a day (most district menu sites have Subscribe).',
      pattern: {
        regex: '^(https?|webcal)://',
        message: 'Paste a link starting with https:// or webcal://',
      },
    }),
    field({
      key: 'menu',
      label: 'Or a weekly menu',
      type: 'text',
      rows: 'weekMenu',
      placeholder: 'Mon: Pizza; Tue: Tacos; Wed: Chicken nuggets; Thu: Pasta; Fri: Fish sticks',
      help: 'Repeats every week. Used when the link has nothing for a day.',
    }),
    field({
      key: 'rotation',
      label: 'Day rotation',
      type: 'text',
      placeholder: 'A, B',
      help: 'The names of the rotating days, in order. Leave empty for none.',
    }),
    field({
      key: 'rotationStart',
      label: 'A recent first day of the rotation',
      type: 'date',
      placeholder: '2026-11-17',
      dependsOn: { key: 'rotation' },
      pattern: { regex: '^\\d{4}-\\d{2}-\\d{2}$', message: 'Write the date as 2026-11-17' },
    }),
    field({
      key: 'noSchool',
      label: 'No-school days',
      type: 'text',
      rows: 'closures',
      placeholder: '2026-11-26 Thanksgiving; 2026-12-21..2027-01-01 Winter break',
      help: 'A day or a range, and what it is. They do not count in the rotation.',
    }),
    field({
      key: 'calendarUrl',
      label: 'School calendar link',
      type: 'url',
      placeholder: 'https://…/district.ics',
      help: 'Days named “No school”, “Break” or “A day”/“B day” on it are picked up.',
      advanced: true,
      pattern: {
        regex: '^(https?|webcal)://',
        message: 'Paste a link starting with https:// or webcal://',
      },
    }),
  ],
  contributes: {
    todayCard: {
      name: 'School day',
      description: 'Lunch and day type today and tomorrow.',
      min: [2.5, 1.5],
      comfort: [4, 2],
      data: 'card',
    },
    ambientSlot: { id: 'school', order: 3, data: 'ambient' },
    events: ['plugin.changed'],
  },
};

export const houseStatusManifest: PluginManifest = {
  id: 'housestatus',
  name: 'House status',
  description:
    'Washer done, garage open, doors unlocked at night with a one-tap lock, energy today.',
  category: 'home',
  step: null,
  connect: 'fields',
  optional: true,
  docs: 'plugin-pack.md',
  directions: [
    'Connect Home Assistant first (Settings, Home Assistant) and allow the locks, garage door and appliance sensors you want here.',
    'Leave the list empty and Mantel picks them itself: locks, garage doors, doors, the washer, dryer and dishwasher, and energy today.',
    'Or list entity ids to show exactly those.',
  ],
  fields: [
    field({
      key: 'entities',
      label: 'Show these',
      type: 'text',
      placeholder: 'lock.front_door; cover.garage_door; sensor.washer_status',
      help: 'Home Assistant entity ids, separated by semicolons. Empty: picked for you.',
    }),
    field({
      key: 'nightFrom',
      label: 'Night starts (hour)',
      type: 'number',
      min: 17,
      max: 23,
      default: 21,
      help: 'From this hour an unlocked door or open garage turns orange.',
    }),
    field({
      key: 'nightBanner',
      label: 'Banner at night when something is open',
      type: 'toggle',
      default: false,
      help: 'Once a night, with a Lock button.',
    }),
    field({
      key: 'doneBanner',
      label: 'Banner when the washer or dryer finishes',
      type: 'toggle',
      default: true,
    }),
  ],
  contributes: {
    todayCard: {
      name: 'House status',
      description: 'Locks, garage, appliances and energy at a glance.',
      min: [3, 2],
      comfort: [4, 3],
      data: 'card',
    },
    ambientSlot: { id: 'housestatus', order: 2, data: 'ambient' },
    events: ['plugin.changed', 'plugin.alert'],
  },
};

export const habitsManifest: PluginManifest = {
  id: 'habits',
  name: 'Habits and plants',
  description:
    'Water the plants every 5 days, vitamins daily: what is due, and when it was last done.',
  category: 'info',
  step: null,
  connect: 'fields',
  optional: true,
  docs: 'plugin-pack.md',
  directions: [
    'Add a row for each one with how often: Water the plants every 5 days, Vitamins every day for Jay, Furnace filter every 3 months.',
    'Add the Habits card to Today and tap Done when it is done. The card counts from there.',
  ],
  fields: [
    field({
      key: 'habits',
      label: 'Habits',
      type: 'text',
      rows: 'habits',
      required: true,
      placeholder:
        'Water the plants every 5 days; Vitamins daily for Jay; Furnace filter every 90 days',
      help: 'How often, and who it is for when it is one person’s.',
    }),
  ],
  contributes: {
    todayCard: {
      name: 'Habits and plants',
      description: 'What is due, overdue, and coming up.',
      min: [2.5, 1.5],
      comfort: [4, 2.5],
      data: 'card',
    },
    ambientSlot: { id: 'habits', order: 4, data: 'ambient' },
    events: ['plugin.changed'],
  },
};

export const qotdManifest: PluginManifest = {
  id: 'qotd',
  name: 'Question of the day',
  description: 'A dinner-table conversation starter, a new one each day from 365.',
  category: 'info',
  step: null,
  connect: 'fields',
  optional: true,
  docs: 'plugin-pack.md',
  directions: ['Add the card to Today. Tap Another one if the question does not land.'],
  fields: [
    field({
      key: 'kids',
      label: 'Kid-friendly questions only',
      type: 'toggle',
      default: true,
    }),
    field({
      key: 'ambient',
      label: 'Show it on Ambient at dinner',
      type: 'toggle',
      default: false,
    }),
    field({
      key: 'dinner',
      label: 'Dinner time',
      type: 'text',
      default: '17:30',
      placeholder: '17:30',
      dependsOn: { key: 'ambient', equals: true },
      pattern: { regex: '^\\d{1,2}:\\d{2}$', message: 'Write the time as 17:30' },
    }),
  ],
  contributes: {
    todayCard: {
      name: 'Question of the day',
      description: 'A conversation starter for dinner.',
      min: [3, 1.5],
      comfort: [4, 2],
      data: 'card',
    },
    ambientSlot: { id: 'qotd', order: 5, data: 'ambient' },
    events: ['plugin.changed'],
  },
};

export const skyManifest: PluginManifest = {
  id: 'sky',
  name: 'Sky',
  description: 'Sunrise, sunset, the moon, and the next thing worth looking up for.',
  category: 'weather',
  step: null,
  connect: 'none',
  optional: true,
  docs: 'plugin-pack.md',
  directions: [
    'Nothing to set up: it uses the home location from Settings, Your home.',
    'Ambient mentions full moons and meteor showers on the night.',
  ],
  fields: [],
  contributes: {
    todayCard: {
      name: 'Sky',
      description: 'Sunrise, sunset, moon phase and the next sky event.',
      min: [2.5, 1.5],
      comfort: [4, 2.5],
      data: 'card',
    },
    ambientSlot: { id: 'sky', order: 6, data: 'ambient' },
    events: ['plugin.changed'],
  },
};

export const feedsManifest: PluginManifest = {
  id: 'feeds',
  name: 'News feeds',
  description: 'Any RSS or Atom feed as a card: local news, a school blog, the word of the day.',
  category: 'info',
  step: null,
  connect: 'fields',
  optional: true,
  docs: 'plugin-pack.md',
  directions: [
    'Tap a suggestion, or add a row with a feed’s link. Most news sites, blogs and podcasts have one: look for RSS, a feed icon, or add /feed to the address.',
    'The card shows each feed’s newest items with how long ago, refreshed every half hour.',
  ],
  fields: [
    field({
      key: 'feeds',
      label: 'Feeds',
      type: 'text',
      rows: 'feeds',
      required: true,
      placeholder: 'Word of the day https://www.merriam-webster.com/wotd/feed/rss2',
      help: 'A name (optional) and the feed’s link.',
    }),
    field({
      key: 'perFeed',
      label: 'Items from each feed',
      type: 'number',
      min: 1,
      max: 10,
      default: 4,
    }),
    field({
      key: 'summaries',
      label: 'Show a line of each summary',
      type: 'toggle',
      default: false,
      help: 'Good for the word of the day: its meaning goes under the word.',
    }),
    field({
      key: 'ambient',
      label: 'Newest headline on Ambient',
      type: 'toggle',
      default: false,
    }),
  ],
  contributes: {
    todayCard: {
      name: 'News feeds',
      description: 'The newest items from your feeds.',
      min: [3, 1.5],
      comfort: [4, 3],
      data: 'card',
    },
    ambientSlot: { id: 'feeds', order: 7, data: 'ambient' },
    events: ['plugin.changed'],
  },
};

/** The words that keep a message away from Claude and off the wall, unless changed. */
export const HEADSUP_NEVER_SHOW =
  'your order, order confirmation, shipped, out for delivery, delivered, tracking number, your package, gift, receipt, invoice, refund, password, amazon';

export const headsupManifest: PluginManifest = {
  id: 'headsup',
  name: 'Family heads-up',
  description:
    'What is coming up on the calendar, and what school and activity email says that the calendar does not have yet.',
  category: 'info',
  step: null,
  connect: 'fields',
  optional: true,
  docs: 'plugin-pack.md',
  directions: [
    'Choose what Mantel may read. Only a label: in Gmail make a label called Mantel, then a filter (search options, Create filter) with the school, coaches and clubs in From, for example: @lincoln.k12.mi.us OR coach@example.com OR teamsnap.com OR signupgenius.com. Choose Apply the label Mantel and tick "Also apply filter to matching conversations".',
    'Your whole inbox: Claude first sees only the sender, subject and first lines of each new message, and reads the rest only when it is about the family’s plans.',
    'Either way Mantel opens the mail read-only: nothing is marked read, moved or sent, and only the last few weeks are looked at. Mail with a never-show word (order, delivery, gift) is skipped before Claude sees it, and Claude leaves out orders, gifts and surprises.',
    'Turn on [2-Step Verification](https://myaccount.google.com/signinoptions/twosv), make an [app password](https://myaccount.google.com/apppasswords) named Mantel, paste it below, press Test, then Save.',
    'Claude (the key from Weather quips) picks out dates, deadlines and things to bring, and checks them against the family calendar. Only what is missing shows up, on this card and in each morning digest. Add puts it on the calendar.',
  ],
  fields: [
    field({
      key: 'provider',
      label: 'Mail service',
      type: 'select',
      default: 'gmail',
      options: [
        { value: 'gmail', label: 'Gmail' },
        { value: 'icloud', label: 'iCloud Mail' },
        { value: 'other', label: 'Another (IMAP)' },
      ],
    }),
    field({
      key: 'address',
      label: 'Email address',
      type: 'text',
      required: true,
      placeholder: 'you@gmail.com',
      pattern: { regex: '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$', message: 'Type a whole email address.' },
    }),
    field({
      key: 'appPassword',
      label: 'App password',
      type: 'secret',
      required: true,
      placeholder: 'abcd efgh ijkl mnop',
      getItHere: {
        label: 'Google app passwords',
        url: 'https://myaccount.google.com/apppasswords',
      },
      help: 'Not your normal password: an app password made for Mantel.',
    }),
    field({
      key: 'mode',
      label: 'What to read',
      type: 'select',
      default: 'label',
      options: [
        { value: 'label', label: 'Only a label' },
        { value: 'inbox', label: 'My whole inbox (Claude decides)' },
      ],
      help: 'A label keeps everything else away from Mantel. The whole inbox lets Claude judge what matters to the family.',
    }),
    field({
      key: 'folder',
      label: 'Label to read',
      type: 'text',
      default: 'Mantel',
      placeholder: 'Mantel',
      help: 'Only mail with this Gmail label (or in this folder) is read. A label inside another is written Family/School.',
      dependsOn: { key: 'mode', equals: 'label' },
    }),
    field({
      key: 'host',
      label: 'IMAP server',
      type: 'text',
      placeholder: 'imap.fastmail.com',
      dependsOn: { key: 'provider', equals: 'other' },
    }),
    field({
      key: 'neverShow',
      label: 'Never show mail with these words',
      type: 'text',
      default: HEADSUP_NEVER_SHOW,
      help: 'Checked in the sender and subject before Claude sees anything. A word also catches longer words that start with it (gift catches gifts). Separate with commas.',
    }),
    field({
      key: 'ahead',
      label: 'Days of the calendar to show',
      type: 'number',
      min: 1,
      max: 21,
      default: 7,
    }),
    field({
      key: 'lookBack',
      label: 'Read mail from the last (days)',
      type: 'number',
      min: 1,
      max: 60,
      default: 21,
      advanced: true,
    }),
    field({
      key: 'every',
      label: 'Check every (minutes)',
      type: 'number',
      min: 5,
      max: 240,
      default: 15,
      advanced: true,
    }),
    field({
      key: 'username',
      label: 'Sign-in name',
      type: 'text',
      advanced: true,
      help: 'Leave empty to sign in with the address above.',
    }),
    field({
      key: 'port',
      label: 'IMAP port',
      type: 'number',
      default: 993,
      min: 1,
      max: 65535,
      advanced: true,
    }),
  ],
  contributes: {
    todayCard: {
      name: 'Family heads-up',
      description: 'Coming up on the calendar, and what email says that it does not have yet.',
      min: [3, 2],
      comfort: [4, 3],
      data: 'card',
    },
    events: ['plugin.changed'],
  },
};

export const customManifest: PluginManifest = {
  id: 'custom',
  name: 'Your own cards',
  description:
    'Values from any link (the pool temperature, the car’s charge) and cards your scripts or Home Assistant send.',
  category: 'info',
  step: null,
  connect: 'fields',
  optional: true,
  docs: 'plugin-pack.md',
  directions: [
    'Add a link that returns JSON or plain text. For JSON, say where the value is, like main.temp or items.0.name.',
    'To send a card from Home Assistant, a script or a Shortcut, make an API token with the Wall cards scope in Settings, Siri and assistants, then PUT /api/cards/dishwasher with {"text": "Dishwasher is done"}. The guide has examples.',
    'Pushed cards have an OK button that clears them, and can leave by themselves after some minutes.',
  ],
  fields: [
    field({
      key: 'title',
      label: 'Card title',
      type: 'text',
      placeholder: 'Around the house',
    }),
    field({
      key: 'links',
      label: 'Values from links',
      type: 'text',
      rows: 'dataLinks',
      placeholder: 'Pool | https://pool.local/api | temp | °F',
      help: 'A name, the link, where the value is in the JSON, and a unit.',
    }),
    field({
      key: 'every',
      label: 'Check the links every (minutes)',
      type: 'number',
      min: 1,
      max: 1440,
      default: 15,
      advanced: true,
    }),
  ],
  contributes: {
    todayCard: {
      name: 'Your own cards',
      description: 'Values from links and cards your scripts send.',
      min: [2.5, 1.5],
      comfort: [4, 2.5],
      data: 'card',
    },
    ambientSlot: { id: 'custom', order: 3, data: 'ambient' },
    events: ['plugin.changed', 'plugin.alert'],
  },
};

export const pluginPackManifests: PluginManifest[] = [
  birthdaysManifest,
  petsManifest,
  pollManifest,
  sportsManifest,
  schoolManifest,
  houseStatusManifest,
  habitsManifest,
  qotdManifest,
  skyManifest,
  feedsManifest,
  customManifest,
  headsupManifest,
];

/** A sample card per pack plugin, for previews of a plugin that is off (and for tests). */
export function pluginPackSamples(now = new Date()): Record<string, PluginBlocksInput> {
  const day = (n: number) => addDays(now, n).toLocaleDateString('en-US', { weekday: 'long' });
  return {
    birthdays: {
      title: 'Birthdays',
      icon: 'cake',
      lines: [
        { icon: 'cake', text: 'Mia turns 11', sub: `${day(3)} · in 3 days`, tone: 'normal' },
        { icon: 'heart', text: 'Mom and Dad: 16 years', sub: 'Dec 12 · in 21 days' },
        { icon: 'cake', text: 'Grandma Rose', sub: 'Jan 2 · in 42 days' },
      ],
    },
    pets: {
      title: 'Pet care',
      icon: 'paw',
      lines: [
        { icon: 'check', text: 'Biscuit · Breakfast', sub: 'Done 7:41 AM by Mia', tone: 'good' },
        {
          icon: 'paw',
          text: 'Biscuit · Dinner',
          sub: 'Due 5:30 PM',
          actions: [
            { name: 'done', label: 'Jay', args: { task: 'biscuit/dinner', by: 'Jay' } },
            { name: 'done', label: 'Mia', args: { task: 'biscuit/dinner', by: 'Mia' } },
          ],
        },
        { icon: 'pill', text: 'Luna · Meds', sub: 'Due 8 PM' },
      ],
    },
    poll: {
      title: 'Pizza or tacos?',
      icon: 'vote',
      lines: [
        { icon: 'trophy', text: 'Tacos', sub: '2 votes · Jay, Mia', tone: 'good' },
        { icon: 'vote', text: 'Pizza', sub: '1 vote · Leo' },
      ],
      footer: 'Closes at 6 PM · Ava has not voted',
    },
    sports: {
      title: 'Sports',
      icon: 'trophy',
      lines: [
        { icon: 'trophy', text: 'Lions 24, Packers 17', sub: 'Live · 4th 2:11', tone: 'warn' },
        {
          icon: 'check',
          text: 'Pistons 112, Knicks 104',
          sub: `Final · Won · ${day(-2)}`,
          tone: 'good',
        },
        { icon: 'calendar', text: 'Pistons at Bulls', sub: `${day(2)} 8 PM · in 2 days` },
        { icon: 'trophy', text: 'Red Wings 2, Bruins 3', sub: 'Final (OT) · Lost · Yesterday' },
      ],
    },
    school: {
      title: 'School · B day',
      icon: 'school',
      lines: [
        { icon: 'lunch', text: 'Lunch: Chicken tacos', sub: 'Today' },
        { icon: 'school', text: 'A day · Pizza', sub: 'Tomorrow' },
        { icon: 'star', text: 'No school', sub: 'Thursday · Thanksgiving', tone: 'good' },
      ],
    },
    housestatus: {
      title: 'House status',
      icon: 'house',
      lines: [
        {
          icon: 'unlock',
          text: 'Front door',
          sub: 'Unlocked',
          tone: 'warn',
          actions: [
            {
              name: 'call',
              label: 'Lock',
              args: { entity: 'lock.front_door', service: 'lock' },
              tone: 'primary',
            },
          ],
        },
        { icon: 'door', text: 'Garage door', sub: 'Closed' },
        { icon: 'washer', text: 'Washer', sub: 'Done 12 min ago', tone: 'good' },
        { icon: 'bolt', text: 'Energy today', sub: '14.2 kWh' },
      ],
    },
    habits: {
      title: 'Habits and plants',
      icon: 'sprout',
      lines: [
        {
          icon: 'sprout',
          text: 'Water the plants',
          sub: 'Due today · last done Sunday',
          tone: 'warn',
          actions: [{ name: 'done', label: 'Done', args: { key: 'water-the-plants' } }],
        },
        { icon: 'check', text: 'Vitamins · Jay', sub: 'Done today', tone: 'good' },
        { icon: 'sprout', text: 'Furnace filter', sub: 'In 34 days' },
      ],
    },
    qotd: {
      title: 'Question of the day',
      icon: 'chat',
      lead: 'If you could have any animal as a pet, what would it be?',
      lines: [],
      actions: [{ name: 'next', label: 'Another one' }],
    },
    sky: {
      title: 'Sky',
      icon: 'sun',
      lines: [
        { icon: 'sunrise', text: 'Sunrise 7:32 AM', sub: 'Sunset 5:08 PM · 9 h 36 min of light' },
        { icon: 'moon', text: 'Waxing gibbous', sub: '78% lit · full moon in 3 days' },
        { icon: 'sparkle', text: 'Geminids peak', sub: 'Dec 14 · in 23 days' },
      ],
    },
    feeds: {
      title: 'News',
      icon: 'news',
      lines: [
        { icon: 'book', text: 'perspicacious', sub: 'Word of the day · 5 h ago' },
        {
          icon: 'news',
          text: 'City opens the new splash pad at Riverside Park',
          sub: 'Local news · 1 h ago',
        },
        {
          icon: 'news',
          text: 'Snow expected Tuesday night; schools watching the forecast',
          sub: 'Local news · 3 h ago',
        },
      ],
    },
    headsup: {
      title: 'Family heads-up',
      icon: 'mail',
      lines: [
        {
          id: 'n1',
          section: 'Not on the calendar',
          icon: 'school',
          text: 'Bianca: picture day',
          sub: `${day(4)} · from Lincoln Elementary`,
          actions: [
            { name: 'add', label: 'Add', args: { id: 'n1' }, tone: 'primary' },
            { name: 'done', label: 'Got it', args: { id: 'n1' }, icon: 'check' },
          ],
        },
        {
          id: 'n2',
          section: 'Not on the calendar',
          icon: 'check',
          text: 'Permission slip for the zoo trip',
          sub: `Due ${day(2)} · from Ms. Park`,
          tone: 'warn',
          actions: [{ name: 'done', label: 'Done', args: { id: 'n2' }, icon: 'check' }],
        },
        {
          section: 'Coming up',
          icon: 'calendar',
          text: 'Bianca · Soccer practice',
          sub: `${day(1)} · 5:30 PM`,
        },
        { section: 'Coming up', icon: 'calendar', text: 'Piano lesson', sub: `${day(3)} · 4 PM` },
      ],
      footer: 'Read from the Mantel label 10 minutes ago',
    },
    custom: {
      title: 'Around the house',
      icon: 'gauge',
      lines: [
        {
          icon: 'washer',
          text: 'Dishwasher is done',
          tone: 'good',
          actions: [{ name: 'clear', label: 'OK', args: { key: 'dishwasher' } }],
        },
        { icon: 'thermometer', text: '82°F', sub: 'Pool' },
        { icon: 'gauge', text: '12', sub: 'People in space' },
      ],
    },
  };
}
