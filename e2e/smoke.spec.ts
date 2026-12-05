import { expect, test, type Page } from '@playwright/test';
import { emptyPort } from '../playwright.config';

/** Fail the test on any uncaught error or console error from the display. */
function watchConsole(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push(`console: ${msg.text()}`);
  });
  return problems;
}

test('every screen, the sheets, the dialogs and the doorbell work in mock mode', async ({
  page,
  request,
}) => {
  const problems = watchConsole(page);
  await page.goto('/?mode=daylight');

  // Today: date, weather, grocery peek, agenda.
  const dock = page.getByRole('navigation', { name: 'Screens' });
  await expect(dock).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(page.getByRole('region', { name: /^Weather,/ })).toBeVisible();
  await expect(page.getByText(/^Now · /)).toBeVisible();

  // Quick add opens in the day sheet and closes with Escape.
  await page.getByRole('button', { name: 'Add an event, a note or a photo' }).click();
  await page.getByRole('button', { name: /An event/ }).click();
  // The add menu is still sliding out when the day sheet arrives: pick the one with the form.
  const sheet = page.getByRole('dialog').filter({ has: page.getByLabel('Event title') });
  await expect(sheet.getByLabel('Event title')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  // The weather card opens its sheet, every tab renders, and a place can be looked up.
  await page.getByRole('button', { name: 'Open the forecast' }).click();
  const wx = page.getByRole('dialog', { name: /^Weather,/ });
  await expect(wx.getByRole('tab', { name: 'Hourly' })).toHaveAttribute('aria-selected', 'true');
  await expect(wx.getByRole('img', { name: /Temperature and rain/ })).toBeVisible();
  await wx.getByRole('tab', { name: '10-day' }).click();
  await expect(
    wx.getByRole('list', { name: 'Ten-day forecast' }).getByRole('listitem'),
  ).toHaveCount(10);
  await wx.getByRole('tab', { name: 'Details' }).click();
  await expect(wx.getByText('Dew point')).toBeVisible();
  await wx.getByRole('tab', { name: 'Alerts' }).click();
  await expect(wx.getByText(/^No alerts for/)).toBeVisible();
  await wx.getByRole('searchbox', { name: 'Search for a place' }).fill('Seattle');
  await wx.getByRole('option', { name: /Seattle/ }).click();
  await expect(wx.getByRole('heading', { name: 'Seattle' })).toBeVisible();
  await wx.getByRole('button', { name: 'Close' }).click();
  await expect(wx).toBeHidden();

  // A pushed warning shows a banner until dismissed. The push only reaches a display whose
  // socket is up, so send it until the server reports a client.
  const warning = {
    type: 'weather.alert',
    payload: {
      locationName: 'Home',
      alert: {
        id: 'smoke-wind',
        event: 'High Wind Warning',
        severity: 'severe',
        headline: 'High Wind Warning until 6 PM',
        description: 'Gusts up to 60 mph.',
        starts: new Date().toISOString(),
        ends: null,
      },
    },
  };
  await expect
    .poll(async () => {
      const res = await request.post('/api/dev/emit', { data: warning });
      expect(res.ok()).toBe(true);
      return ((await res.json()) as { clients: number }).clients;
    })
    .toBeGreaterThan(0);
  const banner = page.getByRole('alert');
  await expect(banner.getByText('High Wind Warning')).toBeVisible();
  await banner.getByRole('button', { name: 'Dismiss' }).click();
  await expect(banner).toBeHidden();

  // The grocery card opens the Lists screen.
  await page.getByRole('button', { name: /list$/ }).first().click();
  await expect(page.locator('.screen[data-screen="lists"]')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Grocery' })).toBeVisible();
  await expect(dock.getByRole('button', { name: 'Lists' })).toHaveAttribute('aria-current', 'page');

  // Month: six weeks and the day sheet for today.
  await dock.getByRole('button', { name: 'Month' }).click();
  const grid = page.getByRole('grid');
  await expect(grid).toBeVisible();
  // Four to six weeks, whatever the month needs.
  await expect(grid.getByRole('gridcell').first()).toBeVisible();
  const cells = await grid.getByRole('gridcell').count();
  expect(cells % 7).toBe(0);
  expect(cells).toBeGreaterThanOrEqual(28);
  expect(cells).toBeLessThanOrEqual(42);
  await grid.locator('.cell.is-today').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Quick add' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();

  // Home: rooms from the fixture, and the lock asks before unlocking.
  await dock.getByRole('button', { name: 'Home' }).click();
  await expect(page.getByText('Living room', { exact: true })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Ceiling' })).toBeVisible();
  await page.getByRole('button', { name: /Front door: Locked/ }).click();
  const confirm = page.getByRole('alertdialog');
  await expect(confirm.getByText('Unlock the front door?')).toBeVisible();
  await confirm.getByRole('button', { name: 'Keep locked' }).click();
  await expect(confirm).toBeHidden();

  // A light is one tile: tap toggles it, a sideways drag dims it.
  const ceiling = page.getByRole('switch', { name: 'Ceiling' });
  const wasOn = await ceiling.getAttribute('aria-checked');
  await ceiling.click();
  await expect(ceiling).not.toHaveAttribute('aria-checked', wasOn ?? 'true');
  await ceiling.click();
  await expect(ceiling).toHaveAttribute('aria-checked', wasOn ?? 'true');
  const tile = (await ceiling.boundingBox())!;
  const dimmed = page.waitForRequest(
    (r) => r.url().endsWith('/api/home/call') && /brightness_pct/.test(r.postData() ?? ''),
  );
  const y = tile.y + tile.height / 2;
  await page.mouse.move(tile.x + tile.width * 0.8, y);
  await page.mouse.down();
  for (let i = 1; i <= 8; i++) await page.mouse.move(tile.x + tile.width * (0.8 - i * 0.05), y);
  await page.mouse.up();
  await dimmed;
  await expect(ceiling).toHaveAttribute('aria-checked', 'true');

  // Arrange: drag a room card onto the next one, and the order changes; Cancel keeps the old.
  await page.getByRole('button', { name: 'Arrange the Home screen' }).click();
  const order = () =>
    page.locator('.hm-rooms > .hm-slot').evaluateAll((els) => els.map((e) => e.dataset.card));
  const before = await order();
  const first = (await page.locator(`.hm-slot[data-card="${before[0]}"]`).boundingBox())!;
  const second = (await page.locator(`.hm-slot[data-card="${before[1]}"]`).boundingBox())!;
  await page.mouse.move(first.x + first.width / 2, first.y + 20);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++)
    await page.mouse.move(
      first.x + first.width / 2 + ((second.x - first.x) * i) / 10,
      first.y + 20 + ((second.y - first.y + second.height / 2) * i) / 10,
    );
  await expect.poll(order).not.toEqual(before);
  await page.mouse.up();
  expect((await order()).slice(0, 2)).toEqual([before[1], before[0]]);
  await page
    .getByRole('region', { name: 'Arrange Home' })
    .getByRole('button', { name: 'Cancel' })
    .click();
  await expect.poll(order).toEqual(before);

  // A doorbell press pops the live view over the screen. Mock HA offers a WebRTC path that
  // cannot connect, so the view falls back to the MJPEG stream.
  const offered = page.waitForRequest(
    (r) =>
      r.method() === 'POST' && /\/api\/home\/cameras\/camera\.front_door\/webrtc$/.test(r.url()),
  );
  const ring = await request.post('/api/dev/doorbell');
  expect(ring.ok()).toBe(true);
  const live = page.getByRole('dialog', { name: "Someone's at the front door" });
  await expect(live).toBeVisible();
  await offered;
  await expect(live.getByRole('img')).toHaveAttribute(
    'src',
    /^\/api\/home\/cameras\/camera\.front_door\/stream/,
  );
  await live.getByRole('button', { name: 'Dismiss' }).click();
  await expect(live).toBeHidden();

  // Ambient by hand, then a tap brings Today back.
  await dock.getByRole('button', { name: 'Ambient mode' }).click();
  const ambient = page.getByRole('button', { name: /^Ambient mode\. Tap to wake/ });
  await expect(ambient).toBeVisible();
  // .first(): on some days a second line (like "Tomorrow is A day · Mac and cheese") also starts with "Tomorrow".
  await expect(ambient.getByText(/^Next · |^Tomorrow/).first()).toBeVisible();
  await ambient.click();
  await expect(ambient).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();

  expect(problems).toEqual([]);
});

test('the Dusk look renders every screen', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/?mode=dusk');
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dusk');
  const dock = page.getByRole('navigation', { name: 'Screens' });
  for (const name of ['Month', 'Lists', 'Home', 'Today']) {
    await dock.getByRole('button', { name }).click();
    await expect(page.locator(`.screen[data-screen="${name.toLowerCase()}"]`)).toBeVisible();
  }
  expect(problems).toEqual([]);
});
test('chores: a routine step is ticked, and a reward is redeemed with the PIN', async ({
  page,
  request,
}) => {
  const problems = watchConsole(page);
  // The two viewports share one server: top Ava up so either run can afford the movie.
  const topUp = await request.post('/api/stars/adjust', {
    data: { personId: 'ava', delta: 20, reason: 'bonus', note: 'Smoke test', pin: '1234' },
  });
  expect(topUp.ok()).toBe(true);

  await page.goto('/?mode=daylight');
  const dock = page.getByRole('navigation', { name: 'Screens' });
  await dock.getByRole('button', { name: 'Lists' }).click();
  await page.getByRole('tab', { name: /Chore chart/ }).click();

  // The routine card: pick the morning and tick a step that isn't done yet.
  await page.getByRole('button', { name: 'Routine now' }).click();
  await page.getByRole('button', { name: /^Morning/ }).click();
  const routine = page.getByRole('region', { name: 'Morning routine' });
  await expect(routine).toBeVisible();
  const step = routine.getByRole('checkbox', { checked: false }).first();
  const label = (await step.getAttribute('aria-label'))!;
  const id = await step.evaluate((el) => {
    const col = el.closest('.rcol')!;
    return `${col.getAttribute('aria-label')}|${[...col.querySelectorAll('.rrow')].indexOf(el)}`;
  });
  await step.click();
  const [col, index] = id.split('|');
  await expect(
    routine.locator(`.rcol[aria-label="${col}"] .rrow`).nth(Number(index)),
  ).toHaveAttribute('aria-checked', 'true');
  expect(label).toBeTruthy();

  // The week's chart groups by part of the day, with icons.
  await page.getByRole('button', { name: 'This week' }).click();
  const ava = page.getByRole('region', { name: "Ava's chores" });
  await expect(ava.getByText(/^Evening · Bedtime$/)).toBeVisible();

  // Rewards: open Ava's stars, redeem the movie with the PIN, see the banner.
  await page.getByRole('button', { name: /^Ava: \d+ stars banked\. Rewards$/ }).click();
  const drawer = page.getByRole('dialog', { name: 'Rewards' });
  await expect(drawer).toBeVisible();
  await drawer.getByRole('button', { name: /^Pick the movie, 10 stars$/ }).click();
  const confirm = page.getByRole('alertdialog');
  await confirm.getByLabel('Admin PIN').fill('1234');
  await confirm.getByRole('button', { name: 'Redeem' }).click();
  await expect(drawer).toBeHidden();
  await expect(page.getByText('Ava got Pick the movie!')).toBeVisible();

  expect(problems).toEqual([]);
});

/** Every settings section, by hash, with the heading each one shows. */
const SECTIONS: Array<[string, string]> = [
  ['home', 'Your home'],
  ['people', 'People'],
  ['calendars', 'Calendars'],
  ['integrations', 'Integrations'],
  ['plugins', 'Plugins'],
  ['homeassistant', 'Home Assistant'],
  ['appearance', 'Appearance'],
  ['layout', 'Layout'],
  ['photos', 'Photos'],
  ['quips', 'Weather quips'],
  ['screens', 'Screens and dock'],
  ['lists', 'Lists and chores'],
  ['companion', 'Phone app'],
  ['capture', 'Capture'],
  ['open', 'Siri and assistants'],
  ['meals', 'Meals'],
  ['chores', 'Chores and rewards'],
  ['places', 'Leave-by places'],
  ['schedule', 'Screen schedule'],
  ['features', 'Features'],
  ['displays', 'Displays'],
  ['health', 'Health'],
  ['backup', 'Backup and restore'],
  ['help', 'Help'],
  ['advanced', 'Advanced'],
];

test('the settings hub shows every section by hash, and the phone page loads', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your home' })).toBeVisible();
  for (const [id, title] of SECTIONS) {
    await page.goto(`/settings#${id}`);
    await expect(page.getByRole('heading', { name: title, exact: true }).first()).toBeVisible();
    await expect(
      page.getByRole('navigation', { name: 'Settings sections' }).locator('[aria-current="page"]'),
    ).toHaveText(new RegExp(title.split(' ')[0]!));
  }

  // Integrations render one card per plugin manifest, calendars have a picker from the setup JSON.
  await page.goto('/settings#integrations');
  await expect(page.getByRole('article', { name: 'Leave-by times' })).toBeVisible();
  await page.goto('/settings#photos');
  await expect(page.getByRole('article', { name: 'iCloud shared album' })).toBeVisible();
  await page.goto('/settings#calendars');
  await expect(page.getByRole('table', { name: 'Calendars on the wall' })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Show Family' })).toBeVisible();
  // Appearance mounts workstream E's section: skin tiles and Follow the season.
  await page.goto('/settings#appearance');
  await expect(page.getByRole('button', { name: 'Poster skin' })).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Follow the season' })).toBeVisible();

  await page.getByRole('link', { name: 'Back to the display' }).click();
  await expect(page.getByRole('navigation', { name: 'Screens' })).toBeVisible();

  await page.goto('/add');
  await expect(page.getByRole('heading', { name: 'Add to a list' })).toBeVisible();

  await page.goto('/settings#appearance');
  // Fonts are shown in their own face, and Preview on the wall opens the real display with the
  // unsaved choice.
  await page.getByRole('button', { name: 'Poster skin' }).click();
  await page.getByRole('radio', { name: 'Caveat' }).click();
  await expect(page.getByRole('img', { name: /^Preview: Poster, Caveat headlines/ })).toBeVisible();
  const [wall] = await Promise.all([
    page.context().waitForEvent('page'),
    page.getByRole('button', { name: 'Preview on the wall' }).click(),
  ]);
  await expect(wall.getByRole('navigation', { name: 'Screens' })).toBeVisible();
  await expect(wall.locator('html')).toHaveAttribute('data-skin', 'poster');
  await expect(wall.getByRole('button', { name: /Preview, not saved/ })).toBeVisible();
  await wall.close();
  expect(problems).toEqual([]);
});

test('three skins render every screen, with their decor, and no console errors', async ({
  page,
}) => {
  const problems = watchConsole(page);
  for (const [skin, decor] of [
    ['poster', 'rules'],
    ['harvest', 'leaves'],
    ['midnight', null],
  ] as const) {
    await page.goto(`/?mode=daylight&skin=${skin}`);
    await expect(page.locator('html')).toHaveAttribute('data-skin', skin);
    const dock = page.getByRole('navigation', { name: 'Screens' });
    for (const name of ['Month', 'Home', 'Today']) {
      await dock.getByRole('button', { name }).click();
      await expect(page.locator(`.screen[data-screen="${name.toLowerCase()}"]`)).toBeVisible();
    }
    if (decor)
      await expect(page.locator(`.skin-decor[data-decor="${skin}"] svg`).first()).toBeAttached();
    else await expect(page.locator('.skin-decor')).toHaveCount(0);
  }
  // The skin's fonts are self-hosted and actually load (Midnight's headline face is Space Grotesk).
  const loaded = await page.evaluate(async () => {
    await document.fonts.ready;
    return [...document.fonts]
      .filter((f) => f.status === 'loaded')
      .map((f) => f.family.replace(/"/g, ''));
  });
  expect(loaded).toContain('Space Grotesk');
  expect(loaded).toContain('Manrope');
  expect(problems).toEqual([]);
});

test('the skin gallery switches skins and makes a custom one', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/demo/skins?screen=month');
  await expect(page.getByRole('heading', { name: 'Skins' })).toBeVisible();
  await expect(page.getByRole('grid')).toBeVisible();
  await page.getByRole('button', { name: 'Poster skin' }).first().click();
  await expect(page.locator('html')).toHaveAttribute('data-skin', 'poster');
  await page
    .getByRole('group', { name: 'Look', exact: true })
    .getByRole('button', { name: 'Dusk' })
    .click();
  await expect(page.locator('html')).toHaveAttribute('data-mode', 'dusk');
  await page.getByRole('switch', { name: 'Follow the season' }).click();
  await page.getByRole('button', { name: 'Create your own' }).click();
  await page.getByRole('button', { name: 'Use this skin' }).click();
  await page.getByRole('switch', { name: 'Follow the season' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-skin', 'custom');
  expect(problems).toEqual([]);
});

test('photo sources: four cards, weights, Google Photos picking, and a captioned Ambient frame', async ({
  page,
}) => {
  const problems = watchConsole(page);
  await page.goto('/settings#photos');
  for (const name of ['iCloud shared album', 'Immich', 'Google Photos', 'Photo folder'])
    await expect(page.getByRole('article', { name })).toBeVisible();
  await expect(page.getByText(/from this day in past years/)).toBeVisible();

  // Weights and toggles are settings: change one and save.
  const immich = page.getByRole('group', { name: 'How much of Immich' });
  // (Both viewports share one mock server, so pick whichever weight is not already saved.)
  const less = immich.getByRole('button', { name: 'Less' });
  const pick = (await less.getAttribute('aria-pressed')) === 'true' ? 'More' : 'Less';
  await immich.getByRole('button', { name: pick }).click();
  await expect(immich.getByRole('button', { name: pick })).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.set-bar').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/^Saved\./)).toBeVisible();

  // Google Photos: Pick photos shows a QR code, then saves what was picked (mock: 12 photos).
  const google = page.getByRole('region', { name: 'Pick from Google Photos' });
  await google.getByRole('button', { name: 'Pick photos' }).click();
  await expect(
    google.getByRole('img', { name: 'QR code for the Google Photos picker' }),
  ).toBeVisible();
  await expect(google.getByText('Saved 12 photos from Google Photos (mock mode).')).toBeVisible({
    timeout: 15_000,
  });

  // Ambient shows the photo's caption line.
  await page.goto('/');
  await page
    .getByRole('navigation', { name: 'Screens' })
    .getByRole('button', { name: 'Ambient mode' })
    .click();
  await expect(page.locator('.ambient .ph-caption').first()).toBeVisible();
  await expect(page.locator('.ambient .ph-caption').first()).toHaveText(/·/);
  expect(problems).toEqual([]);
});

test('the old calendar setup address redirects into Settings', async ({ request }) => {
  const res = await request.get('/api/calendar/setup', { maxRedirects: 0 });
  expect(res.status()).toBe(302);
  expect(res.headers()['location']).toBe('/settings#calendars');
});

test('the setup wizard walks every step and lands in Settings', async ({ page }) => {
  const problems = watchConsole(page);
  await page.goto('/setup');
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible();
  // A fresh server asks for the admin PIN first; once one project has set it, the other finds
  // the PIN in place and this (mock, pre-paired) browser is let straight through.
  const again = page.getByLabel('Admin PIN again');
  await expect(again.or(page.getByText('This browser is paired'))).toBeVisible();
  if (await again.isVisible()) {
    await expect(page.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await page.getByLabel('Admin PIN', { exact: true }).fill('1234');
    await again.fill('1234');
    await page.getByRole('button', { name: 'Set the PIN' }).click();
    // Either this browser set the PIN, or the other project beat it to it; both end here.
    await expect(page.getByText('This browser is paired')).toBeVisible();
  }
  await page.getByRole('button', { name: 'Continue' }).click();

  await expect(page.getByRole('heading', { name: 'Your home' }).first()).toBeVisible();
  await expect(page.getByLabel('Location')).toBeVisible();
  await page.getByRole('button', { name: 'Save and continue' }).click();

  await expect(page.getByRole('heading', { name: 'People' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Save and continue' }).click();

  await expect(page.getByRole('heading', { name: 'Calendars' }).first()).toBeVisible();
  await expect(page.getByRole('article', { name: 'Google Calendar' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip for now' }).click();

  await expect(page.getByRole('heading', { name: 'Home Assistant' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Skip for now' }).click();

  await expect(page.getByRole('heading', { name: 'Photos and extras' }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Save and continue' }).click();

  await expect(page.getByRole('heading', { name: 'Put it on the wall' })).toBeVisible();
  await page.getByRole('button', { name: 'Finish and open Settings' }).click();
  await expect(page).toHaveURL(/\/settings/);
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  // The project that lost the PIN race gets a 403 from /api/admin/pin, which the browser logs.
  expect(problems.filter((p) => !/Failed to load resource/.test(p))).toEqual([]);
});

test('a fresh install shows an empty state with a Settings link on every screen', async ({
  page,
}) => {
  const problems = watchConsole(page);
  await page.goto(`http://127.0.0.1:${emptyPort}/?mode=daylight`);
  const dock = page.getByRole('navigation', { name: 'Screens' });
  await expect(dock).toBeVisible();

  // Today: no weather (no location yet) and no calendars.
  await expect(page.getByText('No weather yet. Tell Mantel where home is.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Set your location' })).toHaveAttribute(
    'href',
    '/settings#home',
  );
  await expect(page.getByText('No calendars connected yet.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Connect a calendar' })).toHaveAttribute(
    'href',
    '/settings#calendars',
  );

  await dock.getByRole('button', { name: 'Lists' }).click();
  await expect(page.getByText(/^No lists yet\./)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Set up lists' })).toHaveAttribute(
    'href',
    '/settings#lists',
  );

  await dock.getByRole('button', { name: 'Home' }).click();
  await expect(page.getByText("Home Assistant isn't connected yet.")).toBeVisible();
  await expect(page.getByRole('link', { name: 'Connect Home Assistant' })).toHaveAttribute(
    'href',
    '/settings#homeassistant',
  );

  // The 501 answers for weather and Home Assistant are expected here; nothing else may fail.
  expect(problems.filter((p) => !/Failed to load resource/.test(p))).toEqual([]);
});

test('Home Assistant is set up from Settings: test, pick rooms and devices, save, turn off', async ({
  page,
  request,
}) => {
  const problems = watchConsole(page);
  await page.goto('/settings#homeassistant');
  const ha = page.locator('section', {
    has: page.getByRole('heading', { name: 'Home Assistant' }),
  });
  await expect(ha).toBeVisible();
  await expect(ha.getByText(/^Connected to Home Assistant/)).toBeVisible();

  // The Test button answers in one sentence.
  await ha.getByRole('button', { name: 'Test', exact: true }).click();
  await expect(ha.getByText(/Home Assistant answered \(mock mode/)).toBeVisible();

  // Rooms from discovery: Kitchen is shown; open it and untick the island, then hide the room.
  const rooms = ha.getByRole('list', { name: 'Rooms on the Home screen' });
  await expect(rooms.getByLabel('Kitchen room name')).toHaveValue('Kitchen');
  await rooms.getByRole('button', { name: 'Choose devices in Kitchen' }).click();
  const island = rooms.getByRole('switch', { name: 'Show Island' });
  await expect(island).toHaveAttribute('aria-checked', 'true');
  await island.click();
  await expect(island).toHaveAttribute('aria-checked', 'false');
  await expect(rooms.getByText('2 of 3 shown')).toBeVisible();
  await rooms.getByRole('switch', { name: 'Show Kitchen' }).click();
  await expect(
    ha.getByRole('list', { name: 'Rooms not on the Home screen' }).getByText('Kitchen'),
  ).toBeVisible();
  await ha.getByRole('button', { name: 'Save rooms and devices' }).click();
  await expect(ha.getByText('Saved. The Home screen is updating.')).toBeVisible();

  // The server applied it without a restart.
  const state = (await (await request.get('/api/home/state')).json()) as {
    areas: { id: string }[];
  };
  expect(state.areas.map((a) => a.id)).not.toContain('kitchen');

  // Put it back the way it was, so the other tests see the fixture rooms.
  await ha.getByRole('switch', { name: 'Show Kitchen' }).click();
  await ha.getByRole('button', { name: 'Save rooms and devices' }).click();
  await expect(ha.getByText('Saved. The Home screen is updating.')).toBeVisible();
  const after = (await (await request.get('/api/home/state')).json()) as {
    areas: { id: string }[];
  };
  expect(after.areas.map((a) => a.id)).toContain('kitchen');

  // Turning Home Assistant off takes the Home screen out of the dock; on brings it back.
  await ha.getByRole('switch', { name: 'Show Home Assistant on the wall' }).click();
  await expect(ha.getByText('Turned off. The Home screen is hidden.')).toBeVisible();
  expect((await request.get('/api/home/state')).status()).toBe(503);
  await page.goto('/?mode=daylight');
  const dock = page.getByRole('navigation', { name: 'Screens' });
  await expect(dock.getByRole('button', { name: 'Today' })).toBeVisible();
  await expect(dock.getByRole('button', { name: 'Home' })).toHaveCount(0);
  await page.goto('/settings#homeassistant');
  await ha.getByRole('switch', { name: 'Show Home Assistant on the wall' }).click();
  await expect(ha.getByText(/^Connected to Home Assistant/)).toBeVisible();
  expect((await request.get('/api/home/state')).status()).toBe(200);
  expect(problems).toEqual([]);
});

test('layout presets switch, and the day sheet and quick add still work in each', async ({
  page,
}) => {
  const problems = watchConsole(page);
  const dock = () => page.getByRole('navigation', { name: 'Screens' });

  // Each Today preset on the display's address, with quick add reachable from every one.
  const todayChecks: Array<[string, () => Promise<void>]> = [
    ['agenda', async () => expect(page.getByRole('button', { name: /list$/ })).toBeVisible()],
    [
      'weather',
      async () => expect(page.getByRole('region', { name: 'The week ahead' })).toBeVisible(),
    ],
    [
      'family',
      async () => {
        const board = page.getByRole('list', { name: 'Family board' });
        await expect(board).toBeVisible();
        expect(await board.getByRole('listitem').count()).toBeGreaterThanOrEqual(4);
      },
    ],
    ['photo', async () => expect(page.locator('.photo-panel .ph-show')).toBeVisible()],
    [
      'poster',
      async () => expect(page.getByRole('region', { name: "Today's bill" })).toBeVisible(),
    ],
  ];
  for (const [preset, check] of todayChecks) {
    await page.goto(`/?mode=daylight&today=${preset}`);
    await expect(dock()).toBeVisible();
    await expect(page.locator(`.today[data-preset="${preset}"]`)).toBeVisible();
    await check();
    await page.getByRole('button', { name: 'Add an event, a note or a photo' }).click();
    await page.getByRole('button', { name: /An event/ }).click();
    const sheet = page.getByRole('dialog').filter({ has: page.getByLabel('Event title') });
    await expect(sheet.getByLabel('Event title')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
  }

  // The Week strip: seven days, the day sheet from a day's header, paging by week.
  await page.goto('/?mode=daylight&month=week');
  await dock().getByRole('button', { name: 'Month' }).click();
  const week = page.getByRole('list', { name: /^Week of / });
  await expect(week).toBeVisible();
  await expect(week.getByRole('listitem')).toHaveCount(7);
  await week.locator('.day.today .dh').click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Quick add' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.getByRole('button', { name: 'Next week' }).click();
  await expect(page.getByRole('heading', { name: /^This week/ })).toBeHidden();
  await page.locator('.wstrip .today-btn').click();
  await expect(page.getByRole('heading', { name: /^This week/ })).toBeVisible();

  expect(problems).toEqual([]);
});

test('Your own layout: the cards from the address, and the editor moves, resizes, adds, saves and previews', async ({
  page,
}) => {
  const problems = watchConsole(page);

  // The display draws each card where the address puts it; a one-row date is a single line.
  await page.goto('/?mode=daylight&today=custom&cards=date:0.0.3.1,photo:0.1.5.7,agenda:5.0.7.8');
  await expect(page.locator('.today[data-preset="custom"]')).toBeVisible();
  await expect(page.locator('.region[data-region="date"] .dateline')).toBeVisible();
  await expect(page.locator('.region[data-region="photo"] .photo-panel')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();

  // A narrow agenda keeps its Day/Week switch, even beside a week card, and its week slides.
  await page.goto('/?mode=daylight&today=custom&cards=agenda:0_0_3_5,date:3_0_4_2,week:3_2_9_6');
  await page.getByRole('button', { name: 'Week', exact: true }).first().click();
  const narrowWeek = page.locator('.region[data-region="agenda"] .week.slide');
  await expect(narrowWeek).toBeVisible();
  expect(await narrowWeek.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await page.getByRole('button', { name: 'Day', exact: true }).first().click();
  await expect(page.locator('.region[data-region="agenda"] .agenda')).toBeVisible();

  // Settings › Layout › Your own: the editor starts from the Agenda layout's cards.
  await page.goto('/settings#layout');
  await page.getByRole('radio', { name: /Your own/ }).click();
  const canvas = page.getByRole('group', { name: 'Today layout' });
  await expect(canvas.getByRole('button', { name: 'Date, 4 by 2' })).toBeVisible();

  // Drag the date's bottom edge up one row to shrink it.
  await canvas.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const grip = canvas.getByRole('button', { name: 'Date, 4 by 2' }).locator('.ced-h-s');
  const box = (await canvas.boundingBox())!;
  const g = (await grip.boundingBox())!;
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2 - box.height / 8, { steps: 5 });
  await page.mouse.up();
  await expect(canvas.getByRole('button', { name: 'Date, 4 by 1' })).toBeVisible();

  // Covering another card is refused with a note; keys move and resize the selected card.
  const weather = canvas.getByRole('button', { name: /^Weather,/ });
  await weather.focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('status').filter({ hasText: 'cover another card' })).toBeVisible();
  // Keys go in half cells.
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Shift+ArrowUp');
  await expect(canvas.getByRole('button', { name: 'Weather, 4 by 3.5' })).toBeVisible();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Shift+ArrowUp');
  await expect(canvas.getByRole('button', { name: 'Weather, 4 by 3' })).toBeVisible();

  // A card stops at its smallest readable size.
  await canvas.getByRole('button', { name: 'Date, 4 by 1' }).focus();
  await page.keyboard.press('Shift+ArrowUp');
  await expect(page.getByRole('status')).toHaveText(/Date can't get smaller than 2 by 1/);

  // Add photos into the room that frees, then remove it again.
  await page
    .getByRole('group', { name: 'Add a card' })
    .getByRole('button', { name: '+ Photos' })
    .click();
  await expect(canvas.getByRole('button', { name: /^Photos, 4 by 2$/ })).toBeVisible();
  await page.getByRole('button', { name: 'Remove Photos' }).click();
  await expect(canvas.getByRole('button', { name: /^Photos,/ })).toHaveCount(0);

  // The agenda's left edge moves right one cell: it shrinks from the left.
  const left = (await canvas
    .getByRole('button', { name: /^Agenda,/ })
    .locator('.ced-h-w')
    .boundingBox())!;
  await page.mouse.move(left.x + left.width / 2, left.y + left.height / 2);
  await page.mouse.down();
  await page.mouse.move(left.x + left.width / 2 + box.width / 12, left.y + left.height / 2, {
    steps: 5,
  });
  await page.mouse.up();
  await expect(canvas.getByRole('button', { name: 'Agenda, 7 by 8' })).toBeVisible();

  // Save it by name, start from a starter, then switch back to the saved one.
  await page.getByLabel('Layout name').fill('Our kitchen');
  await page.getByRole('button', { name: 'Save as my layout' }).click();
  await expect(page.getByRole('status')).toHaveText(/Saved as “Our kitchen”/);
  await page.getByRole('button', { name: 'Start from Week at a glance' }).click();
  await expect(canvas.getByRole('button', { name: 'Week, 12 by 6.5' })).toBeVisible();
  await page.getByRole('button', { name: 'Use Our kitchen' }).click();
  await expect(canvas.getByRole('button', { name: 'Agenda, 7 by 8' })).toBeVisible();

  // The preview shows the real Today screen with this layout.
  await page.getByRole('button', { name: 'Preview', exact: true }).click();
  const frame = page.frameLocator('iframe[title="Preview of Today"]');
  await expect(frame.locator('.today[data-preset="custom"]')).toBeVisible();
  await page.getByRole('button', { name: 'Delete Our kitchen' }).click();
  await expect(page.getByRole('button', { name: 'Use Our kitchen' })).toHaveCount(0);

  expect(problems).toEqual([]);
});

test('plugin cards: trash day on Today, kitchen timers from the dock, a timer banner, and the editor lists them', async ({
  page,
  request,
}) => {
  const problems = watchConsole(page);

  // A plugin card on a custom layout, drawn from the plugin's blocks.
  await page.goto('/?mode=daylight&today=custom&cards=plugin:trash:0.0.4.3,agenda:4.0.8.8');
  const trash = page.locator('.region[data-region="plugin:trash"] .plugin-card');
  await expect(trash).toBeVisible();
  await expect(trash.getByText('Recycling', { exact: true })).toBeVisible();

  // The timers chip in the dock opens the sheet; a preset starts a timer that counts down.
  await page.locator('.dock .pchip[data-plugin="timers"]').click();
  const sheet = page.getByRole('dialog', { name: 'Kitchen timers' });
  await sheet.getByRole('button', { name: '1 min', exact: true }).click();
  await expect(page.getByText('1 min timer started.')).toBeVisible();
  const row = sheet.locator('li', { hasText: '1 min timer' }).first();
  await expect(row.locator('.pb-count')).toHaveText(/^0:[0-5]\d$|^1:00$/);
  await row.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('1 min timer cancelled.')).toBeVisible();
  await page.keyboard.press('Escape');

  // A timer that rings shows a banner on every display; Stop clears it.
  await request.post('/api/plugins/timers/actions/start', {
    data: { args: { seconds: 1, label: 'Smoke test' } },
  });
  const banner = page.getByRole('alert').filter({ hasText: 'Smoke test is done' });
  await expect(banner).toBeVisible();
  await banner.getByRole('button', { name: 'Stop' }).click();
  await expect(banner).toBeHidden();

  // Settings › Layout › Your own lists plugin cards under "From plugins".
  await page.goto('/settings#layout');
  await page.getByRole('radio', { name: /Your own/ }).click();
  const canvas = page.getByRole('group', { name: 'Today layout' });
  // Make room: the starting layout fills the grid.
  await canvas.getByRole('button', { name: /^List,/ }).click();
  await page.getByRole('button', { name: 'Remove List' }).click();
  await page
    .getByRole('group', { name: 'Add a card from a plugin' })
    .getByRole('button', { name: '+ Kitchen timers' })
    .click();
  await expect(canvas.getByRole('button', { name: /^Kitchen timers,/ })).toBeVisible();

  expect(problems).toEqual([]);
});

test('plugin pack: six cards on Today, a family poll, pet care, and the gallery adds a card', async ({
  page,
}) => {
  const problems = watchConsole(page);
  const cards = [
    'plugin:birthdays:0.0.4.3',
    'plugin:pets:4.0.4.4',
    'plugin:poll:8.0.4.4',
    'plugin:sports:0.3.4.3',
    'plugin:school:4.4.4.2',
    'plugin:sky:8.4.4.4',
    'plugin:qotd:0.6.4.2',
    'plugin:habits:4.6.4.2',
  ].join(',');
  await page.goto(`/?mode=daylight&today=custom&cards=${cards}`);
  for (const id of ['birthdays', 'pets', 'poll', 'sports', 'school', 'sky', 'qotd', 'habits'])
    await expect(
      page.locator(`.region[data-region="plugin:${id}"] .plugin-card .pb`),
    ).toBeVisible();
  await expect(page.getByText('Mia turns 11')).toBeVisible();
  await expect(page.getByText('Lions 24, Packers 17')).toBeVisible();

  // Ask a poll from the card, vote for one person, then close it.
  const poll = page.locator('.region[data-region="plugin:poll"] .plugin-card');
  await poll.getByRole('textbox', { name: 'Ask the family' }).fill('Pizza or tacos?');
  await poll.getByRole('button', { name: 'Ask' }).click();
  await expect(poll.locator('.pb-head b')).toHaveText('Pizza or tacos?');
  await poll.locator('li', { hasText: /^J/ }).last().getByRole('button', { name: 'Tacos' }).click();
  await poll.getByRole('button', { name: 'Close now' }).click();
  await expect(poll.locator('.pb-head b')).toHaveText('Tacos wins');

  // Another question of the day.
  const qotd = page.locator('.region[data-region="plugin:qotd"] .plugin-card');
  const first = await qotd.locator('.pb-lead').textContent();
  await qotd.getByRole('button', { name: 'Another one' }).click();
  await expect(qotd.locator('.pb-lead')).not.toHaveText(first ?? '');

  // The gallery in Settings: previews, and Add to Today.
  await page.goto('/settings#plugins');
  const tile = page.getByRole('article', { name: 'Habits and plants' });
  await expect(tile.locator('.plg-preview .pb')).toBeVisible();
  await tile.getByRole('button', { name: 'Add to Today' }).click();
  await expect(tile.getByRole('button', { name: 'On Today' })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Sky' }).locator('.plg-preview')).toContainText(
    /Sunrise|Sunset/,
  );

  expect(problems).toEqual([]);
});

test('fill and scale reach the edges of the viewport', async ({ page }) => {
  const problems = watchConsole(page);
  const size = page.viewportSize()!;
  const panelBox = async () => (await page.locator('.panel').boundingBox())!;

  await page.goto('/?mode=daylight&fit=fill');
  await expect(page.getByRole('navigation', { name: 'Screens' })).toBeVisible();
  let box = await panelBox();
  expect(Math.abs(box.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(box.width - size.width)).toBeLessThanOrEqual(2);
  expect(Math.abs(box.height - size.height)).toBeLessThanOrEqual(2);

  // Scale 120%: still edge to edge, with a panel that holds a fifth less in each direction.
  await page.goto('/?mode=daylight&fit=scale&scale=1.2');
  await expect(page.getByRole('navigation', { name: 'Screens' })).toBeVisible();
  box = await panelBox();
  expect(Math.abs(box.width - size.width)).toBeLessThanOrEqual(2);
  const logical = await page.locator('.panel').evaluate((el) => ({
    width: el.clientWidth,
    height: el.clientHeight,
  }));
  expect(logical.height).toBe(Math.round(820 / 1.2));
  expect(Math.abs(logical.width * 1.2 - size.width * (820 / size.height))).toBeLessThan(3);

  // A short, wide browser window (a laptop): the panel is wider than the viewport before it is
  // scaled, and must still sit at the left edge, not slide off to the right.
  await page.setViewportSize({ width: 1000, height: 545 });
  for (const q of ['fit=fill', 'fit=scale&scale=1', 'fit=scale&scale=1.2']) {
    await page.goto(`/?mode=daylight&${q}`);
    await expect(page.getByRole('navigation', { name: 'Screens' })).toBeVisible();
    box = await panelBox();
    expect(Math.abs(box.x), q).toBeLessThanOrEqual(1);
    expect(Math.abs(box.y), q).toBeLessThanOrEqual(1);
    expect(Math.abs(box.width - 1000), q).toBeLessThanOrEqual(2);
  }

  expect(problems).toEqual([]);
});

test('the meal planner plans a dinner from a favourite and sends its ingredients to the grocery list', async ({
  page,
  request,
}) => {
  const problems = watchConsole(page);
  await page.goto('/?mode=daylight');

  // Tonight on Today opens the planner on this week.
  await page.getByRole('button', { name: 'Open the meal planner' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Meal planner' });
  await expect(sheet.getByLabel('Meal plan')).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Monday dinner: Tacos' })).toBeVisible();

  // Sunday dinner comes from the Meals calendar; plan a favourite over it.
  await sheet.getByRole('button', { name: /^(Plan )?Sunday dinner/ }).click();
  await expect(sheet.getByRole('heading', { name: 'Sunday dinner' })).toBeVisible();
  // (The other viewport's run planned it already: Change opens the picker again.)
  const change = sheet.getByRole('button', { name: 'Change' });
  if (await change.isVisible()) await change.click();
  await sheet.getByRole('button', { name: 'Plan Sheet-pan chicken' }).click();
  await expect(page.getByText('Sheet-pan chicken for Sunday dinner')).toBeVisible();
  const planned = sheet.getByRole('button', { name: 'Sunday dinner: Sheet-pan chicken' });
  await expect(planned).toBeVisible();

  // Its ingredients go to the grocery list (a second project run finds them already there).
  await planned.click();
  await sheet.getByRole('button', { name: /^Add ingredients to Grocery/ }).click();
  await expect(
    page.getByText(/^Added \d+ items? to Grocery|^Everything is already on Grocery/),
  ).toBeVisible();
  const lists = await (await request.get('/api/lists')).json();
  const grocery = lists.lists.find((l: { name: string }) => l.name === 'Grocery');
  expect(grocery.items.map((i: { text: string }) => i.text)).toEqual(
    expect.arrayContaining(['Potatoes', 'Carrots', 'Lemon']),
  );

  // The favourites manager opens from the week.
  await sheet.getByRole('button', { name: 'Back to the week' }).click();
  await sheet.getByRole('button', { name: 'Favourites' }).click();
  await expect(sheet.getByRole('button', { name: 'Edit Tacos' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();

  // The meals-week card on a custom Today layout lists the dinners and opens the planner too.
  await page.goto(
    '/?mode=daylight&today=custom&cards=date:0.0.4.2,meals-week:0.2.4.6,agenda:4.0.8.8',
  );
  const card = page.getByRole('button', { name: /Dinners this week/ });
  await expect(card.getByText('Sheet-pan chicken')).toBeVisible();
  await card.click();
  await expect(page.getByRole('dialog', { name: 'Meal planner' })).toBeVisible();

  // Settings › Meals: slots, grocery list and the calendar mirror.
  await page.goto('/settings#meals');
  await expect(page.getByRole('switch', { name: 'Meal planner' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Meal slots' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Grocery list' })).toBeVisible();
  expect(problems).toEqual([]);
});

test('the recipe box imports a link, plans it for Thursday dinner and sends it to the grocery list', async ({
  page,
  request,
}) => {
  const problems = watchConsole(page);
  await page.goto('/?mode=daylight');
  await page.getByRole('button', { name: 'Open the meal planner' }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Meal planner' });
  await sheet.getByRole('button', { name: 'Recipes' }).click();

  // The grid: eight mock recipes with photos, search and tags.
  const grid = sheet.getByLabel('Recipe box');
  await expect(grid.getByRole('button', { name: 'Open Weeknight beef tacos' })).toBeVisible();
  expect(await grid.getByRole('button', { name: /^Open / }).count()).toBeGreaterThanOrEqual(8);
  await sheet.getByRole('searchbox', { name: 'Search recipes' }).fill('cheddar');
  await expect(grid.getByRole('button', { name: /^Open / })).toHaveCount(1);
  await sheet.getByRole('searchbox', { name: 'Search recipes' }).fill('');

  // Paste a link: mock mode reads the saved page through the real JSON-LD reader.
  await sheet.getByRole('button', { name: 'Add a recipe' }).click();
  await sheet
    .getByRole('textbox', { name: 'Recipe link' })
    .fill('https://recipes.example/sections');
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  const recipe = sheet.getByLabel('Brown Butter Chocolate Chip Cookies', { exact: true });
  await expect(
    recipe.getByRole('heading', { name: 'Brown Butter Chocolate Chip Cookies' }),
  ).toBeVisible();
  await expect(
    recipe.getByRole('button', { name: /1 cup \(226g\) unsalted butter/ }),
  ).toBeVisible();

  // The servings stepper rescales: 24 to 25 is not tidy, 24 to 48 via the server is; check one step.
  await recipe.getByRole('button', { name: 'More servings' }).click();
  await expect(recipe.getByText('25 servings')).toBeVisible();
  await recipe.getByRole('button', { name: 'Fewer servings' }).click();

  // Tap to strike an ingredient.
  const butter = recipe.getByRole('button', { name: /unsalted butter/ });
  await butter.click();
  await expect(butter).toHaveAttribute('aria-pressed', 'true');

  // Plan this: Thursday dinner.
  await recipe.getByRole('button', { name: 'Plan this' }).click();
  await recipe
    .getByRole('button', { name: /^Thursday \d+$/ })
    .first()
    .click();
  await recipe.getByRole('group', { name: 'Meal' }).getByRole('button', { name: 'Dinner' }).click();
  await recipe.getByRole('button', { name: 'Plan for Thursday dinner' }).click();
  await expect(
    page.getByText('Brown Butter Chocolate Chip Cookies for Thursday dinner'),
  ).toBeVisible();

  // Its ingredients go to the grocery list, with amounts.
  await recipe.getByRole('button', { name: 'Add ingredients to the grocery list' }).click();
  await expect(
    page.getByText(/^Added \d+ to Grocery|already there|topped up|^Everything is already/).first(),
  ).toBeVisible();
  const lists = await (await request.get('/api/lists')).json();
  const grocery = lists.lists.find((l: { name: string }) => l.name === 'Grocery');
  expect(grocery.items.map((i: { text: string }) => i.text).join('|')).toMatch(/dark chocolate/);

  // Cook mode: one step at a time, a timer for a step that names a time, the screen kept on.
  await recipe.getByRole('button', { name: 'Start cooking' }).click();
  const cook = sheet.getByLabel('Cooking Brown Butter Chocolate Chip Cookies');
  await expect(cook.getByText('Step 1 of 5')).toBeVisible();
  await expect(cook.getByRole('button', { name: 'Set a timer for 7 min' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('mantel.keepAwake'))).not.toBeNull();
  await cook.getByRole('button', { name: 'Next step' }).click();
  await expect(cook.getByText('Step 2 of 5')).toBeVisible();
  await cook.getByRole('button', { name: 'Done cooking' }).click();
  await expect(cook).toBeHidden();

  // The planner's Thursday dinner opens the recipe.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Open the meal planner' }).first().click();
  // (The planned Thursday may fall in next week: page there when it does.)
  const week = await (await request.get('/api/meals/week')).json();
  const onThursday = (w: {
    days: string[];
    meals: Array<{ date: string; slot: string; recipeId?: string }>;
  }) => w.meals.find((m) => m.date === w.days[3] && m.slot === 'dinner' && m.recipeId);
  if (!onThursday(week)) await sheet.getByRole('button', { name: 'Next week' }).click();
  await sheet
    .getByRole('button', { name: 'Thursday dinner: Brown Butter Chocolate Chip Cookies' })
    .click();
  await expect(
    sheet.getByRole('heading', { name: 'Brown Butter Chocolate Chip Cookies' }),
  ).toBeVisible();
  await expect(sheet.getByText('Thursday dinner', { exact: true })).toBeVisible();
  expect(problems).toEqual([]);
});

test('people and touch: person filter, guest mode, live swipe, a weekly event with a place', async ({
  page,
}) => {
  const problems = watchConsole(page);
  // One mock server serves both sizes: each run adds its own series.
  const swim = `Swim ${test.info().project.name}`;
  await page.goto('/?mode=daylight');
  const dock = page.getByRole('navigation', { name: 'Screens' });
  await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();

  // Agenda chips: tap Ava, her events stay bright and the rest dim; tap again to clear.
  const agenda = page.locator('.agenda');
  await agenda.getByRole('button', { name: 'Show Ava' }).click();
  await expect(agenda.getByRole('button', { name: /^Showing Ava/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(agenda.getByText(/ for Ava$/)).toBeVisible();
  await expect(agenda.locator('.ev.pf-dim').first()).toBeVisible();
  await agenda.getByRole('button', { name: /^Showing Ava/ }).click();
  await expect(agenda.locator('.pf-dim')).toHaveCount(0);

  // The dock's chips work from any screen: Month dims everyone but Sam.
  await dock.getByRole('button', { name: 'Month' }).click();
  await dock.getByRole('button', { name: 'Show Sam' }).click();
  await expect(page.locator('.mgrid .pill.pf-dim').first()).toBeVisible();
  await dock.getByRole('button', { name: /^Showing Sam/ }).click();
  await expect(page.locator('.mgrid .pf-dim')).toHaveCount(0);

  // Lists too: with Sam chosen, Ava's list items and her chore card dim; unowned items stay.
  await dock.getByRole('button', { name: 'Lists' }).click();
  await dock.getByRole('button', { name: 'Show Sam' }).click();
  const grid = page.locator('.lgrid');
  await expect(grid.locator('li.pf-dim .litem').first()).toBeVisible();
  await expect(grid.locator('li:not(.pf-dim) .litem').first()).toBeVisible();
  // The chore chart: switch to Ava from the dock and Leo's card dims while hers stays bright.
  await page.getByRole('tab', { name: /Chore chart/ }).click();
  await page.getByRole('button', { name: 'This week' }).click();
  await expect(page.getByRole('region', { name: "Ava's chores" })).toHaveClass(/pf-dim/);
  await dock.getByRole('button', { name: 'Show Ava' }).click();
  await expect(page.getByRole('region', { name: "Leo's chores" })).toHaveClass(/pf-dim/);
  await expect(page.getByRole('region', { name: "Ava's chores" })).not.toHaveClass(/pf-dim/);
  await dock.getByRole('button', { name: /^Showing Ava/ }).click();
  await expect(page.locator('.chart .pf-dim')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Lists' }).click();

  // Guest mode: only Today and Month in the dock, and it survives a reload in this tab.
  await dock.getByRole('button', { name: /^Guest mode/ }).click();
  await expect(dock.getByRole('button', { name: 'Lists' })).toHaveCount(0);
  await expect(dock.getByRole('button', { name: 'Home' })).toHaveCount(0);
  await page.reload();
  await expect(dock.getByRole('button', { name: 'Guest mode is on. Turn off' })).toBeVisible();
  await dock.getByRole('button', { name: 'Guest mode is on. Turn off' }).click();
  await expect(dock.getByRole('button', { name: 'Lists' })).toBeVisible();

  // Live swipe: drag Today left from the date and the next screen follows the finger in.
  await dock.getByRole('button', { name: 'Today' }).click();
  await expect(page.locator('.screen[data-screen="today"]')).toBeVisible();
  const panel = (await page.locator('.screens').boundingBox())!;
  const y = panel.y + 90;
  const x0 = panel.x + panel.width * 0.3;
  await page.mouse.move(x0, y);
  await page.mouse.down();
  for (let i = 1; i <= 10; i++) await page.mouse.move(x0 - i * 30, y + 2);
  await expect(page.locator('.screen-peek')).toHaveCount(1);
  for (let i = 11; i <= 16; i++) await page.mouse.move(x0 - i * 30, y + 2);
  await page.mouse.up();
  await expect(page.locator('.screen[data-screen="month"]')).toBeVisible();
  await expect(dock.getByRole('button', { name: 'Month' })).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.screen-peek')).toHaveCount(0);

  // Quick add: a weekly event on a date from the picker, with a place and a countdown star.
  await page.locator('.mgrid .today-btn').click();
  await page.locator('.mgrid .cell.is-today').click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('button', { name: 'Quick add' }).click();
  await sheet.getByLabel('Event title').fill(swim);
  await sheet.getByRole('button', { name: 'Other date' }).click();
  await sheet.getByRole('button', { name: 'Next month' }).click();
  await sheet.locator('.qp-day:not(.out)', { hasText: /^10$/ }).click();
  await sheet.getByRole('button', { name: /^Every (Sun|Mon|Tue|Wed|Thu|Fri|Sat)$/ }).click();
  await sheet.getByRole('button', { name: 'L Leo' }).click();
  await sheet.getByLabel('Place').fill('123 Pool Rd, Springfield');
  await expect(sheet.getByText('Gets a leave-by time on the day')).toBeVisible();
  await sheet.getByRole('button', { name: 'Count down to it' }).click();
  await sheet.getByRole('button', { name: 'Add to calendar' }).click();
  await expect(sheet.getByRole('button', { name: 'Quick add' })).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).click();

  // It repeats every week next month.
  await page.locator('.mgrid button[aria-label="Next month"]').click();
  const swims = page.locator('.mgrid .pill', { hasText: swim });
  await expect(swims.first()).toBeVisible();
  expect(await swims.count()).toBeGreaterThanOrEqual(3);

  // Editing one occurrence asks "this one or all".
  await page
    .locator('.mgrid .cell', { has: page.locator('.pill', { hasText: swim }) })
    .nth(1)
    .click();
  await sheet.getByRole('button', { name: `Edit ${swim}` }).click();
  await expect(sheet.getByLabel('Place')).toHaveValue('123 Pool Rd, Springfield');
  await sheet.getByLabel('Event title').fill(`${swim} (pool B)`);
  await sheet.getByRole('button', { name: 'Save' }).click();
  await sheet.getByRole('button', { name: 'Change this one' }).click();
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.mgrid .pill', { hasText: `${swim} (pool B)` })).toHaveCount(1);

  expect(problems).toEqual([]);
});

/* ---------- v3 C: the companion app, wall notes, Magic Import and push ---------- */

/** A 1×1 PNG: enough for the mock import, which ignores the pixels and returns the fixtures. */
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
  'base64',
);

test.describe('companion app on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('every tab opens, a note goes up, a photo is read and added, and the manifest is served', async ({
    page,
    request,
  }) => {
    const problems = watchConsole(page);
    // The server is shared across projects and retries, so this run's note gets its own text.
    const noteText = `Back by six ${Date.now().toString(36)}`;

    // Installable: a manifest and a service worker at the root.
    const manifest = await request.get('/manifest.webmanifest');
    expect(manifest.ok()).toBe(true);
    expect((await manifest.json()).start_url).toBe('/app');
    expect((await request.get('/sw.js')).ok()).toBe(true);

    await page.goto('/app');
    const tabs = page.getByRole('navigation', { name: 'Companion tabs' });
    await expect(tabs).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Add to a list' })).toBeVisible();
    await expect(page.getByRole('complementary', { name: 'Add to home screen' })).toBeVisible();
    await page.getByRole('button', { name: 'Got it' }).click();

    await tabs.getByRole('button', { name: 'Calendar' }).click();
    await expect(page.getByRole('heading', { name: 'Calendar' })).toBeVisible();
    await expect(page).toHaveURL(/#calendar$/);
    await tabs.getByRole('button', { name: 'Meals' }).click();
    await expect(page.getByRole('heading', { name: 'Meals' })).toBeVisible();
    // v4 B: recipes under Meals, with a paste box for a link found on the phone.
    await page.getByRole('button', { name: 'Recipes', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Recipe link' })).toBeVisible();
    await page.getByRole('button', { name: /Weeknight beef tacos/ }).click();
    await expect(page.getByRole('heading', { name: 'Weeknight beef tacos' })).toBeVisible();
    await page.getByRole('button', { name: '+ Grocery' }).click();
    await page.getByRole('button', { name: '‹ All recipes' }).click();
    await page.getByRole('button', { name: 'This week' }).click();
    await tabs.getByRole('button', { name: 'Chores' }).click();
    await expect(page.getByRole('heading', { name: 'Chores' })).toBeVisible();

    // A note for the wall.
    await tabs.getByRole('button', { name: 'Note' }).click();
    await expect(page.getByRole('heading', { name: 'Note for the wall' })).toBeVisible();
    await page.getByRole('textbox', { name: 'Note' }).fill(noteText);
    await page.getByRole('button', { name: 'Put it on the wall' }).click();
    await expect(
      page.getByRole('region', { name: 'Notes on the wall now' }).getByText(noteText),
    ).toBeVisible();

    // Magic Import from the Lists tab: the mock reads the fixtures off any photo, and nothing is
    // written until Add.
    await page.goto('/app#lists');
    await expect(page.getByRole('button', { name: 'Take a photo' })).toBeEnabled();
    await page.getByTestId('import-file').setInputFiles({
      name: 'flyer.png',
      mimeType: 'image/png',
      buffer: TINY_PNG,
    });
    // v4 K: the photo lands in the inbox and is reviewed with the inbox's review.
    await expect(page.getByRole('heading', { name: 'flyer.png' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Events found' })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Add Science fair' })).toBeChecked();
    await page.getByRole('checkbox', { name: 'Add Glue sticks' }).click();
    await page.getByRole('button', { name: /^Add selected \(\d+\)$/ }).click();
    await expect(page.getByRole('heading', { name: /^Added / })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
    const { lists } = (await (await request.get('/api/lists')).json()) as {
      lists: Array<{ id: string; items: Array<{ text: string }> }>;
    };
    const grocery = lists.find((l) => l.id === 'list-grocery')!.items.map((i) => i.text);
    expect(grocery).toContain('Poster board');
    expect(grocery).not.toContain('Glue sticks');

    // The old address still opens the app.
    await page.goto('/add');
    await expect(tabs).toBeVisible();
    expect(problems).toEqual([]);
  });
});

test('the wall shows notes, the + button offers a note, a drawing or a photo, and a phone can subscribe to push', async ({
  page,
  request,
}) => {
  const problems = watchConsole(page);
  // One mock server serves both sizes: each run leaves its own notes.
  const who = test.info().project.name;
  await request.post('/api/notes', {
    data: { kind: 'text', text: `Dentist at 4 (${who})`, color: 'sun' },
  });
  await page.goto('/?mode=daylight&today=custom&cards=date:0.0.3.1,notes:0.1.5.7,agenda:5.0.7.8');
  const notes = page.locator('.notes-card');
  await expect(notes.getByText(`Dentist at 4 (${who})`)).toBeVisible();

  await page.getByRole('button', { name: 'Add an event, a note or a photo' }).click();
  const menu = page.getByRole('dialog');
  await expect(menu.getByRole('button', { name: /A note/ })).toBeVisible();
  await expect(menu.getByRole('button', { name: /A drawing/ })).toBeVisible();
  await expect(menu.getByRole('button', { name: /A photo of a flyer/ })).toBeVisible();
  await menu.getByRole('button', { name: /A note/ }).click();
  await page.getByRole('textbox', { name: 'Note' }).fill(`Pizza Friday (${who})`);
  await page.getByRole('button', { name: 'Put it on the wall' }).click();
  await expect(notes.getByText(`Pizza Friday (${who})`)).toBeVisible();

  // Push in mock: a fake endpoint subscribes, a test message lands in the outbox, and Settings
  // lists the phone.
  const sub = await request.post('/api/push/subscriptions', {
    data: {
      endpoint: 'https://push.example.test/fake-endpoint',
      keys: { p256dh: 'BPfake', auth: 'fakeauth' },
      events: ['doorbell', 'chores'],
      personId: null,
    },
  });
  expect(sub.ok()).toBe(true);
  const { subscription } = (await sub.json()) as { subscription: { id: string } };
  const sent = await request.post(`/api/push/subscriptions/${subscription.id}/test`);
  expect(((await sent.json()) as { ok: boolean }).ok).toBe(true);
  await page.goto('/settings#companion');
  await expect(page.getByRole('heading', { name: 'Phone app' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Phones with notifications' })).toContainText(
    'Doorbell, Chores',
  );
  await expect(page.getByText('The photo is sent to Anthropic')).toBeVisible();
  await request.delete(`/api/push/subscriptions/${subscription.id}`);
  expect(problems).toEqual([]);
});

/* ---------- v4 K: capture from anywhere ---------- */

test('the inbox: forwarded mail waits on the dock chip, is reviewed, edited, added and undone', async ({
  page,
  request,
}) => {
  const problems = watchConsole(page);
  // The mock mailbox delivered the school newsletter (PDF) and Maya's invite (a photo).
  await expect
    .poll(
      async () => ((await (await request.get('/api/inbox')).json()) as { pending: number }).pending,
    )
    .toBeGreaterThanOrEqual(2);
  await page.goto('/?mode=daylight');
  await page.getByRole('button', { name: /^Inbox: \d+ things? to check$/ }).click();
  const inbox = page.getByRole('dialog', { name: 'Inbox' });
  await expect(inbox.getByRole('heading', { name: /things? to check$/ })).toBeVisible();
  await inbox.getByRole('button', { name: /Lincoln Lions News/ }).click();
  await expect(inbox.getByRole('region', { name: 'The original' })).toBeVisible();
  await inbox.getByRole('button', { name: /Maya's party!/ }).click();
  const review = inbox.getByRole('article', { name: "Review Maya's party!" });
  await expect(review.getByRole('img', { name: /maya-party-invite/ })).toBeVisible();
  await expect(review.getByRole('checkbox', { name: "Add Maya's birthday party" })).toBeChecked();
  // Edit the time, then add both things.
  await review.getByRole('textbox', { name: 'Start time' }).fill('15:00');
  await review.getByRole('button', { name: 'Add all 2' }).click();
  await expect(page.getByText('Added 1 event and 1 list item.')).toBeVisible();
  const lists = async () =>
    (
      (await (await request.get('/api/lists')).json()) as {
        lists: Array<{ id: string; items: Array<{ text: string }> }>;
      }
    ).lists
      .find((l) => l.id === 'list-grocery')!
      .items.map((i) => i.text);
  expect(await lists()).toContain('Birthday present for Maya');
  // Undo takes it all back, and the invite is waiting again.
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Undone. It is back in the inbox.')).toBeVisible();
  expect(await lists()).not.toContain('Birthday present for Maya');
  await expect(inbox.getByRole('button', { name: /Maya's party!/ })).toBeVisible();
  await inbox.getByRole('button', { name: 'Close' }).click();

  // Settings shows how things get in.
  await page.goto('/settings#capture');
  await expect(page.getByRole('heading', { name: 'Forward to Mantel' }).first()).toBeVisible();
  await expect(page.getByRole('textbox', { name: "Jay's email" })).toBeVisible();
  await page.getByRole('button', { name: /iPhone: the Send to Mantel shortcut/ }).click();
  await page.getByRole('button', { name: 'Make a key for the shortcut' }).click();
  await page.getByRole('button', { name: 'Test' }).click();
  await expect(page.getByText(/^The key works/)).toBeVisible();
  expect(problems).toEqual([]);
});

test.describe('the inbox on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('pasted text is read, a newsletter is reviewed, and the share target is declared', async ({
    page,
    request,
  }) => {
    const problems = watchConsole(page);
    const manifest = (await (await request.get('/manifest.webmanifest')).json()) as {
      share_target: { action: string; method: string };
    };
    expect(manifest.share_target).toMatchObject({ action: '/app/share', method: 'POST' });

    await page.goto('/app#inbox');
    await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible();
    await page.getByRole('textbox', { name: 'Text to read' }).fill('Dentist Tuesday at 3');
    await page.getByRole('button', { name: 'Read it' }).click();
    const review = page.getByRole('article', { name: /^Review Dentist Tuesday at 3/ });
    await expect(review.getByRole('checkbox', { name: 'Add Dentist' })).toBeChecked();
    await review.getByRole('button', { name: 'Dismiss' }).click();

    await page.getByRole('button', { name: /Lincoln Lions News/ }).click();
    const nl = page.getByRole('article', { name: /^Review Lincoln Lions News/ });
    await expect(nl.getByRole('region', { name: 'Events found' })).toBeVisible();
    await nl.getByRole('button', { name: 'Show the original' }).click();
    await expect(nl.getByRole('link', { name: 'Open the PDF' })).toBeVisible();
    await page.getByRole('button', { name: '‹ Inbox' }).click();
    await expect(page.getByRole('region', { name: 'Waiting to be checked' })).toBeVisible();
    expect(problems).toEqual([]);
  });
});

test('list sharing: two linked lists with a status, the picker, and stop sharing', async ({
  page,
}) => {
  const problems = watchConsole(page);
  await page.goto('/settings#lists');
  const section = page.locator('#list-sharing');
  await expect(section.getByRole('heading', { name: 'Share lists with other apps' })).toBeVisible();
  await expect(section.getByText('Why not Apple Notes?')).toBeVisible();
  await expect(section.getByText('Apple Reminders · Groceries')).toBeVisible();
  await expect(section.getByText('Todoist · Home')).toBeVisible();
  // Chores isn't shared: open the picker, pick Home Assistant, choose a to-do list.
  const chores = section.locator('.ls-row', { hasText: 'Chores' });
  await chores.getByRole('button', { name: 'Share this list with…' }).click();
  const picker = section.getByRole('group', { name: 'Share Chores with' });
  await expect(picker.getByRole('button', { name: /Apple Reminders/ })).toBeVisible();
  await picker.getByRole('button', { name: /Home Assistant/ }).click();
  await expect(picker.getByRole('button', { name: /Shopping list/ })).toBeVisible();
  await picker.getByRole('button', { name: /Shopping list/ }).click();
  await expect(section.getByText(/now shared with Home Assistant/)).toBeVisible();
  await expect(chores.getByText('Home Assistant · Shopping list')).toBeVisible();
  await chores.getByRole('button', { name: 'Stop sharing' }).click();
  await expect(chores.getByText('Only on Mantel')).toBeVisible();
  // The Mac helper and the Shortcuts recipe are a tap away.
  await section.getByRole('button', { name: /Apple Reminders on a Mac/ }).click();
  await expect(section.getByRole('button', { name: 'Show a pairing code' })).toBeVisible();
  expect(problems).toEqual([]);
});

/* ---------- v4 O: tokens, natural add, Siri, Alexa, Home Assistant, Claude ---------- */

test('Siri and assistants: a token is made, used for /api/say and MCP, and revoked', async ({
  page,
  request,
}) => {
  const problems = watchConsole(page);
  await page.goto('/settings#open');
  await expect(
    page.getByRole('heading', { name: 'Siri and assistants', exact: true }),
  ).toBeVisible();

  // Natural add: test a phrase without adding it.
  await page.getByRole('textbox', { name: 'Try a phrase' }).fill('dentist Tuesday at 3');
  await page.getByRole('button', { name: 'Test', exact: true }).click();
  await expect(page.getByText(/Would add Dentist .* at 3 PM/)).toBeVisible();

  // Make a token for Siri; the secret shows once and the guides fill it in.
  await page.getByRole('button', { name: 'New token for Siri' }).click();
  await page.getByLabel('Admin PIN').fill('1234');
  await page.getByRole('button', { name: 'Make token' }).click();
  const secretRow = page.locator('.open-secret code');
  await expect(secretRow).toHaveText(/^mtl_/);
  const secret = (await secretRow.textContent())!;
  await page.getByRole('button', { name: /Add to Mantel by voice/ }).click();
  await expect(page.getByText(`Bearer ${secret}`).first()).toBeVisible();

  // The token works from outside: a phrase, the spoken day, and MCP.
  const auth = { authorization: `Bearer ${secret}` };
  const said = await request.post('/api/say', {
    headers: auth,
    data: { text: 'pickles and limes' },
  });
  expect((await said.json()).speech).toMatch(/^Added pickles and limes to /);
  const today = await request.get('/api/today.txt', { headers: auth });
  expect(await today.text()).toMatch(/^Today is/);
  const tools = await request.post('/mcp', {
    headers: auth,
    data: { jsonrpc: '2.0', id: 1, method: 'tools/list' },
  });
  expect((await tools.json()).result.tools.length).toBeGreaterThan(3);
  // A Siri token cannot change settings.
  expect((await request.get('/api/settings', { headers: auth })).status()).toBe(403);

  // The Alexa and Claude guides open.
  await page.getByRole('button', { name: /Alexa, ask Mantel to add milk/ }).click();
  await expect(page.getByText('Interaction model (JSON Editor)')).toBeVisible();
  await page.getByRole('button', { name: /Let Claude read and add/ }).click();
  await expect(page.getByText(/claude mcp add --transport http mantel/)).toBeVisible();

  // Revoke it: the token stops working.
  await page
    .getByRole('button', { name: /^Revoke Siri/ })
    .first()
    .click();
  await page
    .getByRole('group', { name: /Revoke Siri/ })
    .getByLabel('Admin PIN')
    .fill('1234');
  await page.getByRole('button', { name: 'Revoke', exact: true }).click();
  await expect(page.getByText('Siri can no longer reach Mantel.')).toBeVisible();
  expect((await request.get('/api/lists', { headers: auth })).status()).toBe(401);
  expect(problems.filter((p) => !/Failed to load resource/.test(p))).toEqual([]);
});

test('digest: the wall card, "since you last looked", a test digest from Settings that opens on the phone', async ({
  page,
  request,
}) => {
  const problems = watchConsole(page);

  // The digest card on a custom Today layout, drawn from the plugin's blocks.
  await page.goto('/?mode=daylight&today=custom&cards=plugin:digest:0.0.4.8,agenda:4.0.8.8');
  const card = page.locator('.region[data-region="plugin:digest"] .plugin-card');
  await expect(card).toBeVisible();
  await expect(card.getByText(/^Dinner/)).toBeVisible();

  // The first look on Today sets this display's mark; changes from elsewhere show next time.
  await page.goto('/?mode=daylight');
  await expect(page.getByRole('button', { name: 'Today' }).first()).toBeVisible();
  await page.waitForTimeout(500);
  const run = Date.now().toString(36);
  for (const text of [`Smoke milk ${run}`, `Smoke eggs ${run}`])
    await request.post('/api/lists/list-grocery/items', { data: { text } });
  // The log compares the list after a short settle; wait until both adds are in it.
  await expect
    .poll(async () => {
      const { entries } = await (await request.get('/api/activity')).json();
      return entries.filter((e: { subject: string }) => e.subject.endsWith(` ${run}`)).length;
    })
    .toBe(2);
  await page.goto('/?mode=daylight');
  const strip = page.getByTestId('since-strip');
  await expect(strip.getByText(/\d+ things added to Grocery/)).toBeVisible();
  await strip.getByRole('button', { name: /added to Grocery/ }).click();
  await expect(page.getByTestId('since-strip')).toBeHidden();

  // Settings: the section, and a test digest that lands in the mock outbox and shows here.
  await page.goto('/settings#digest');
  await expect(page.getByRole('heading', { name: 'Digest and reminders' })).toBeVisible();
  await page.getByRole('button', { name: 'Send me a test digest' }).click();
  await expect(page.getByText(/Sent to 1 phone/)).toBeVisible();
  await expect(page.getByTestId('digest-preview')).toBeVisible();
  const { messages } = await (await request.get('/api/push/outbox')).json();
  const sent = messages.at(-1);
  expect(sent.kind).toBe('digest');
  expect(sent.url).toMatch(/^\/app#digest\//);

  // The notification opens the digest page on the phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(sent.url);
  await expect(page.getByTestId('digest')).toBeVisible();
  await page.getByRole('button', { name: 'Tomorrow' }).click();
  await expect(page.getByRole('heading', { name: /^Tomorrow, / })).toBeVisible();

  expect(problems).toEqual([]);
});

test('Ring timeline: open from Home, switch camera and day, step between events', async ({
  page,
}) => {
  await page.goto('/?mode=daylight');
  await page
    .getByRole('navigation', { name: 'Screens' })
    .getByRole('button', { name: 'Home' })
    .click();
  await page.getByRole('button', { name: 'Scroll back through recordings' }).click();
  const sheet = page.getByRole('dialog', { name: 'Recordings' });
  await expect(sheet).toBeVisible();
  // Mock Ring keeps no footage, so the still and the note show.
  await expect(sheet.getByRole('status')).toContainText('Ring kept nothing');
  await sheet.getByRole('tab', { name: 'Driveway' }).click();
  await expect(sheet.getByRole('tab', { name: 'Driveway' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await sheet.getByRole('tab', { name: 'Yesterday' }).click();
  await expect(
    sheet.getByRole('button', { name: /^(Human|Vehicle|Motion|Package) at / }).first(),
  ).toBeAttached();
  const before = await sheet.locator('.rt-scroll').evaluate((el) => el.scrollLeft);
  await sheet.getByRole('button', { name: 'Earlier event' }).click();
  await expect
    .poll(() => sheet.locator('.rt-scroll').evaluate((el) => el.scrollLeft))
    .toBeLessThan(before);
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet).toBeHidden();
});

test('plugin setup: rows instead of typed lists, and the card previews before Save', async ({
  page,
}) => {
  const problems = watchConsole(page);
  await page.goto('/settings#plugins');
  const tile = page.locator('article.plg-tile[data-plugin="pets"]');
  await tile.getByRole('button', { name: /^(Set up|Settings)$/ }).click();
  await tile.getByRole('button', { name: '+ Add a pet' }).click();
  await tile.getByLabel('Pet’s name').last().fill('Rex');
  await tile.getByLabel('Job 1', { exact: true }).last().fill('Walk');
  // The preview redraws from the rows, marked as not saved.
  const preview = tile.getByLabel('Pet care preview');
  await expect(tile.getByText('Preview, not saved yet')).toBeVisible();
  await expect(preview.getByText('Walk', { exact: true })).toBeVisible();
  // The plain box still holds the same text, for pasting a long list.
  await tile.getByRole('button', { name: 'Type it instead' }).click();
  await expect(tile.getByRole('textbox', { name: 'Pets and their jobs' })).toHaveValue('Rex: Walk');
  expect(problems).toEqual([]);
});

test('family heads-up: email notices on the card and in the digest, gift order left out', async ({
  page,
}) => {
  const problems = watchConsole(page);
  await page.goto('/settings#plugins');
  const tile = page.locator('article.plg-tile[data-plugin="headsup"]');
  await expect(tile.getByText('Not on the calendar')).toBeVisible();
  await expect(tile.getByText(/Soccer practice moved to 6 PM/)).toBeVisible();
  await expect(tile.getByText(/necklace|gift/i)).toHaveCount(0);
  await page.goto('/app#digest');
  await expect(page.getByText('From email · not on the calendar')).toBeVisible();
  await expect(page.getByText(/Zoo trip permission slip/)).toBeVisible();
  expect(problems).toEqual([]);
});
