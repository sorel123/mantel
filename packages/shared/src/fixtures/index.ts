/**
 * Fixtures for every REST route, used by the server's mock mode (`MOCK=1`) and by tests.
 * Dates are generated relative to `now` so the mock always looks like "today".
 * Every value here must parse against its route's response schema (see fixtures.test.ts).
 */
import { companionRouteFixtures } from '../companion.js';
import { inboxRouteFixtures } from '../inbox.js';
import { DEFAULT_PANEL, type JsonRouteName, type ResponseOf } from '../api.js';
import { addDays, startOfDay, toLocalIso } from '../time.js';
import { MOCK_WEBRTC_ANSWER } from '../home-webrtc.js';
import { ringDevices, ringEvents, ringStatus } from './ring.js';
import { eventsInRange, countdowns, meals } from './calendar.js';
import { homeConfig, homeConnection, homeDiscovery, homeState, mediaPlayers } from './home.js';
import {
  geocodeCandidates,
  healthDetails,
  integrationStatuses,
  pluginManifests,
  settingsBundle,
  setupState,
} from './integrations.js';
import { mealFavourites, mealsWeek } from './meals.js';
import { mockRecipes } from './recipes.js';
import { openRouteFixtures } from './open.js';
import { chores, lists, rewardRouteFixtures } from './lists.js';
import { listSyncRouteFixtures } from './list-sync.js';
import { PluginBlocks, PluginChip } from '../plugins.js';
import { pluginBlocks, pluginChips } from './plugin-cards.js';
import { calendars, people } from './people.js';
import { photoCaption, photos, photoSourceRouteFixtures } from './photos.js';
import { digestRouteFixtures, sampleActivity } from './digest.js';
import { settings } from './settings.js';
import { commute, weather, weatherForPlace, weatherPlaces, weatherQuip } from './weather.js';

export * from './calendar.js';
export * from './digest.js';
export * from './home.js';
export * from './integrations.js';
export * from './lists.js';
export * from './list-sync.js';
export * from './meals.js';
export * from './recipes.js';
export * from './ring.js';
export * from './open.js';
export * from './people.js';
export * from './photos.js';
export * from './photo-manifests.js';
export * from './plugin-cards.js';
export * from './plugin-pack.js';
export * from './settings.js';
export * from './weather.js';
export { DEFAULT_PANEL };

export const MOCK_DEVICE_KEY = 'mock-device-key-0000000000';
export const MOCK_PAIRING_CODE = '000000';

/** One sample response per JSON route. */
export function routeFixtures(now = new Date()): {
  [N in JsonRouteName]: ResponseOf<N>;
} {
  const s = settings();
  const today = startOfDay(now);
  const allLists = lists();
  const firstItem = allLists[0]!.items[0]!;
  const choreSet = chores(now);
  const players = mediaPlayers(now);
  const home = homeState(now);
  const events = eventsInRange(now, today, addDays(today, 1));
  return {
    pair: { deviceId: 'dev-mock', deviceKey: MOCK_DEVICE_KEY },
    pairLocal: { deviceId: 'dev-mock', deviceKey: MOCK_DEVICE_KEY },
    updateCheck: {
      current: '0.1.0',
      checked: true,
      latest: '0.2.0',
      available: true,
      url: 'https://github.com/sorel123/mantel/releases/latest',
      notes: 'Sample release notes.',
    },
    bootstrap: {
      version: '0.1.0',
      mock: true,
      serverTime: toLocalIso(now),
      timezone: s.timezone,
      people,
      calendars,
      settings: {
        location: s.location,
        units: s.units,
        schedule: s.schedule,
        appearance: s.appearance,
        layout: s.layout,
        homeLayout: s.homeLayout,
        screens: s.screens,
        defaultScreen: s.defaultScreen,
        integrations: s.integrations,
        sinceStrip: s.digest.sinceStrip,
      },
      theme: s.theme,
      panel: DEFAULT_PANEL,
      flags: s.flags,
      device: null,
    },
    calendar: { events: eventsInRange(now, addDays(today, -35), addDays(today, 42)) },
    calendarQuick: { event: events[0]! },
    calendarEventPatch: { event: events[0]! },
    calendarEventDelete: { ok: true },
    countdowns: { countdowns: countdowns(now) },
    meals: meals(now),
    weather: weather(now),
    weatherPlace: weatherForPlace(now, weatherPlaces[0]!),
    weatherSearch: { places: weatherPlaces },
    weatherQuip: { quip: weatherQuip(now) },
    commute: commute(now, { force: true }),
    photosNext: {
      photos: photos(DEFAULT_PANEL).map((p, i) => ({
        ...p,
        url: `/api/photos/${p.id}`,
        caption: photoCaption(i, now),
      })),
    },
    homeState: home,
    homeCall: { ok: true, entity: home.entities[0]! },
    homeAnnounce: { ok: true, targets: home.announceTargets.map((t) => t.id) },
    cameraWebrtcOffer: {
      session: 'webrtc-mock',
      answer: MOCK_WEBRTC_ANSWER,
      candidates: [],
      expiresAt: new Date(now.getTime() + 120_000).toISOString(),
    },
    cameraWebrtcConfig: { iceServers: [] },
    cameraWebrtcCandidate: { ok: true },
    cameraWebrtcCandidates: { candidates: [], closed: false },
    cameraWebrtcClose: { ok: true },
    ringStatus: ringStatus(),
    ringEvents: {
      events: ringEvents(ringDevices[0]!.id, now.getTime() - 86_400_000, now.getTime()),
    },
    ringLiveOffer: { session: 'ring-live-mock', answer: MOCK_WEBRTC_ANSWER, maxSeconds: 60 },
    ringLiveClose: { ok: true },
    media: { players },
    mediaCall: { ok: true, player: players[0]! },
    homeConnection: homeConnection(now),
    homeConnectionPut: homeConnection(now),
    homeConnectionTest: { ok: true, message: 'Connected to Home Assistant 2026.10.2.' },
    homeDiscover: homeDiscovery(now),
    homeConfig: homeConfig(now),
    homeConfigPut: homeConfig(now),
    homeConfigImportYaml: homeConfig(now),
    homeConfigExportYaml: { yaml: 'areas:\n  - id: living_room\n    name: Living room\n' },
    lists: { lists: allLists },
    listAddItem: { item: firstItem },
    itemPatch: { item: { ...firstItem, done: true } },
    itemDelete: { ok: true },
    listCreate: { list: { id: 'list-new', name: 'Hardware store', source: 'local', items: [] } },
    listsReorder: { lists: allLists },
    listPatch: { list: { ...allLists[0]!, home: true } },
    listDelete: { ok: true },
    chores: choreSet,
    choreDone: { chore: choreSet.chores[0]!, stars: choreSet.stars },
    choreUndo: { chore: choreSet.chores[0]!, stars: choreSet.stars },
    choreCreate: { chore: choreSet.chores[0]! },
    choreDelete: { ok: true },
    settings: s,
    settingsPut: s,
    devices: {
      devices: [
        {
          id: 'dev-mock',
          name: 'Kitchen iPad',
          createdAt: toLocalIso(addDays(now, -7)),
          lastSeenAt: toLocalIso(now),
          revokedAt: null,
          current: true,
        },
        {
          id: 'dev-old',
          name: 'Surface Pro',
          createdAt: toLocalIso(addDays(now, -30)),
          lastSeenAt: toLocalIso(addDays(now, -9)),
          revokedAt: toLocalIso(addDays(now, -8)),
          current: false,
        },
      ],
    },
    deviceRevoke: { ok: true },
    deviceRename: {
      device: {
        id: 'dev-mock',
        name: 'Kitchen wall',
        createdAt: toLocalIso(addDays(now, -7)),
        lastSeenAt: toLocalIso(now),
        revokedAt: null,
        current: true,
      },
    },
    pairingCode: { code: '482913', expiresAt: toLocalIso(new Date(now.getTime() + 15 * 60_000)) },
    displayState: { at: toLocalIso(now), screen: 'on', ambient: false, brightness: 100 },
    displayReload: { ok: true, clients: 1 },
    health: {
      ok: true,
      version: '0.1.0',
      mock: true,
      uptimeSeconds: 12,
      lastSync: {
        calendar: toLocalIso(now),
        weather: toLocalIso(now),
        photos: null,
        home: toLocalIso(now),
        lists: toLocalIso(now),
      },
    },
    plugins: { plugins: pluginManifests },
    pluginBlocks: { blocks: PluginBlocks.parse(pluginBlocks(now)['trash/card']) },
    pluginChip: { chip: PluginChip.parse(pluginChips(now)['timers/chip']) },
    pluginPreview: { blocks: null },
    pluginOptions: { options: [] },
    cardPut: { ok: true, message: '“Dishwasher is done” is on the wall.' },
    cardDelete: { ok: true, message: 'Cleared.' },
    pluginAction: { ok: true, message: '5 min timer started.' },
    integrations: { integrations: integrationStatuses(now) },
    integrationPut: { integration: integrationStatuses(now)[2]! },
    integrationTest: { ok: true, message: 'Connected to Home Assistant 2026.10, 3 rooms found.' },
    integrationAuthorizeUrl: {
      url: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=mock&scope=calendar',
      redirectUri: 'http://localhost:8787/api/calendar/google/callback',
      pasteBack: true,
    },
    integrationCallback: { integration: integrationStatuses(now)[0]! },
    healthDetails: healthDetails(now),
    adminPin: { ok: true, pinSet: true },
    setupState: setupState(),
    setupStatePut: setupState(),
    settingsExport: settingsBundle(now),
    settingsImport: { ok: true, secretsRestored: ['google', 'homeassistant'] },
    geocode: { candidates: geocodeCandidates },
    ...companionRouteFixtures(now),
    ...photoSourceRouteFixtures(now),
    ...rewardRouteFixtures(now),
    ...digestRouteFixtures(now),
    ...listSyncRouteFixtures(now),
    ...mealFixtures(now),
    ...inboxRouteFixtures(now),
    ...openRouteFixtures(now),
    ...recipeFixtures(now),
  };
}

/** v4 B: the recipe box's routes. */
function recipeFixtures(now: Date) {
  const recipes = mockRecipes(now);
  const recipe = recipes[0]!;
  return {
    recipes: { recipes },
    recipe: { recipe },
    recipeCreate: { recipe },
    recipePatch: { recipe },
    recipeDelete: { ok: true as const },
    recipeImport: {
      recipe,
      via: 'link' as const,
      message: 'Read from the recipe on the page.',
      existing: false,
    },
    recipeToGrocery: {
      listId: 'list-grocery',
      listName: 'Grocery',
      added: ['1 lb ground beef', '8 small flour tortillas'],
      merged: ['2 cups shredded cheddar'],
      skipped: ['Salsa'],
    },
  };
}

/** v3 M: the meal planner's routes. */
function mealFixtures(now: Date) {
  const week = mealsWeek(now);
  const favourites = mealFavourites(now);
  const toGrocery = {
    listId: 'list-grocery',
    listName: 'Grocery',
    added: ['Tortillas', 'Ground beef', 'Salsa'],
    skipped: ['Cheddar'],
  };
  return {
    mealsWeek: week,
    mealsPlan: { meal: week.meals[0]! },
    mealFavourites: { favourites },
    mealFavouriteCreate: { favourite: favourites[0]! },
    mealFavouritePatch: { favourite: favourites[0]! },
    mealFavouriteDelete: { ok: true as const },
    mealsWeekToGrocery: toGrocery,
    mealToGrocery: toGrocery,
    mealsUnbought: {
      weekStart: week.weekStart,
      items: [
        {
          ingredient: 'Tortillas',
          onList: false,
          meals: [{ date: week.days[0]!, slot: 'dinner' as const, title: 'Tacos' }],
        },
      ],
    },
  };
}

/** One sample of every WebSocket event. */
export function wsFixtures(now = new Date()) {
  const today = startOfDay(now);
  const home = homeState(now);
  return [
    {
      type: 'calendar.changed',
      payload: { from: toLocalIso(today), to: toLocalIso(addDays(today, 7)) },
    },
    {
      type: 'home.state',
      payload: { entity: { ...home.entities[3]!, state: 'on', attrs: { brightness: 153 } } },
    },
    {
      type: 'home.doorbell',
      payload: { cameraEntityId: 'camera.front_door', at: toLocalIso(now), durationSeconds: 30 },
    },
    {
      type: 'ring.event',
      payload: {
        event: {
          id: 'ring-front-door-1',
          deviceId: 'ring-front-door',
          kind: 'ring',
          subType: null,
          at: now.getTime(),
        },
      },
    },
    { type: 'home.presence', payload: { presence: home.presence } },
    { type: 'media.state', payload: { player: { ...mediaPlayers(now)[0]!, state: 'paused' } } },
    { type: 'list.changed', payload: { listId: 'list-grocery' } },
    { type: 'chores.changed', payload: {} },
    {
      type: 'rewards.redeemed',
      payload: {
        personId: 'ava',
        rewardId: 'reward-movie',
        title: 'Pick the movie',
        cost: 10,
        at: toLocalIso(now),
      },
    },
    { type: 'weather.updated', payload: { weather: weather(now) } },
    {
      type: 'weather.alert',
      payload: {
        locationName: 'Home',
        alert: {
          id: 'alert-wind',
          event: 'High Wind Warning',
          severity: 'severe',
          headline: 'High Wind Warning until 6 PM',
          description: 'South winds 30 to 40 mph with gusts up to 60 mph. Secure loose objects.',
          starts: toLocalIso(now),
          ends: toLocalIso(addDays(today, 1)),
        },
      },
    },
    { type: 'plugin.changed', payload: { id: 'timers', cleared: ['t1'] } },
    {
      type: 'plugin.alert',
      payload: {
        id: 'timers',
        key: 't1',
        title: 'Pasta is done',
        text: 'Set for 10 min',
        icon: 'bell',
        chime: true,
        actions: [
          { name: 'add', label: '+1 min', args: { id: 't1', minutes: 1 }, tone: 'normal' },
          { name: 'stop', label: 'Stop', args: { id: 't1' }, tone: 'primary' },
        ],
      },
    },
    { type: 'display.reload', payload: {} },
    { type: 'display.wake', payload: { reason: 'presence' } },
    { type: 'display.sleep', payload: { reason: 'schedule' } },
    { type: 'notes.changed', payload: {} },
    { type: 'inbox.changed', payload: { pending: 2 } },
    { type: 'activity.added', payload: { entry: sampleActivity(now)[0]! } },
  ] as const;
}
