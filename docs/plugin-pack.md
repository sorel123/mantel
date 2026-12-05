# The plugin pack

Eleven small plugins that put something useful on the wall. Each has a Today card, most add an
Ambient line, a few add a dock chip and a banner. Turn them on and off, preview them and add
their card to Today from **Settings, Plugins**. All of them work in mock mode with sample data.

| Plugin                      | What it shows                                                                                                                              | Set up                                                                                                                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Birthdays and anniversaries | The next birthdays with ages ("Mia turns 11, in 3 days"), a chip and a morning banner on the day                                           | Type `Mia 2015-03-14; Grandma 03-02; Mom and Dad anniversary 2010-06-12`. Events named "birthday" or "anniversary" on your calendars are found by themselves                                                |
| Pet care                    | Each pet's jobs today; tap a name to mark it done by them. Orange at its time, a banner when late, resets at midnight                      | `Biscuit: breakfast 7:30, dinner 17:30, walk; Luna: meds 8pm`                                                                                                                                               |
| Family poll                 | "Pizza or tacos?" asked from the card's text box (or a suggestion), one row per person, closes itself and names the winner                 | Nothing. Close-after minutes and the winner banner are optional                                                                                                                                             |
| Sports                      | Each team's last result (past week) and next game, the live score (checked every minute while live), a banner at the final                 | Pick the league and team in rows (ESPN's own list), and/or a team's `.ics` schedule link. Stored as `nfl/det; eng.1/359`                                                                                    |
| School day                  | Lunch and A/B day today and tomorrow (tomorrow first after 3 PM), the next day off                                                         | A menu link (`.ics`) or `Mon: Pizza; Tue: Tacos`, the rotation (`A, B`) and a recent first day, no-school days (`2026-11-26 Thanksgiving; 2026-12-21..2027-01-01 Winter break`) or the school calendar link |
| House status                | Locks with a Lock button, garage doors with Close, doors, washer/dryer, energy today. Orange at night                                      | Needs Home Assistant. Leave the list empty to have it pick from the allowed entities                                                                                                                        |
| Habits and plants           | What is due, overdue and coming up, with last-done; Done restarts the count                                                                | `Water the plants every 5 days; Vitamins daily for Jay; Furnace filter every 3 months`                                                                                                                      |
| Question of the day         | A conversation starter from 371 bundled questions (344 kid-friendly), the same on every display all day                                    | Optional: show it on Ambient at dinner                                                                                                                                                                      |
| Sky                         | Sunrise, sunset, day length, moon phase, next full moon (with its name), solstice/equinox or meteor shower                                 | Nothing: it uses the home location                                                                                                                                                                          |
| News feeds                  | The newest items of any RSS or Atom feeds, with how long ago; optionally a line of each summary and a headline on Ambient                  | A feed link per row; one-tap Word of the day, NPR, BBC and NASA                                                                                                                                             |
| Your own cards              | Values read from links (a JSON value by its path, or plain text) and cards your scripts push                                               | Rows of name, link, where in the JSON, unit. Pushing needs an API token with the Wall cards scope (below)                                                                                                   |
| Family heads-up             | What is coming up on the family calendar, and what school and activity email says that the calendar does not have yet, with Add and Got it | A Gmail address and app password, and either a label (filled by a Gmail filter) or the whole inbox. Uses the Claude key from Weather quips (below)                                                          |

## Setting them up

Birthdays, pet care, habits and the school day's weekly menu and no-school days are edited as
rows in Settings, Plugins (a name, a month and day picker, a time box), and the card beside the
form redraws as you type, marked "Not saved". The field still stores the plain text shown in the
table above, so "Type it instead" takes a pasted list, and an entry the rows cannot read is kept
and flagged in amber rather than dropped. The parsers and the row conversion live once in
`packages/shared/src/plugin-setup.ts`.

## Sending a card from Home Assistant or a script

Make an API token in Settings, Siri and assistants with the **Wall cards** scope (the Home Assistant
preset has it), then:

```sh
curl -X PUT http://mantel.local:8787/api/cards/dishwasher \
  -H "Authorization: Bearer mtl_…" -H "content-type: application/json" \
  -d '{"text": "Dishwasher is done", "icon": "washer", "tone": "good", "minutes": 120, "banner": true}'
curl -X DELETE http://mantel.local:8787/api/cards/dishwasher -H "Authorization: Bearer mtl_…"
```

The key (`dishwasher`) names the card: sending it again replaces it. `text` is required; `sub`,
`icon`, `tone` (`normal`, `warn`, `good`), `minutes` (it leaves by itself) and `banner` (a banner
with a chime, once) are optional. Every pushed card has an OK button that clears it. In Home
Assistant, a `rest_command`:

```yaml
rest_command:
  mantel_card:
    url: http://mantel.local:8787/api/cards/{{ key }}
    method: PUT
    headers:
      x-mantel-token: !secret mantel_token
    content_type: application/json
    payload: '{"text": "{{ text }}", "tone": "{{ tone | default(''normal'') }}", "minutes": {{ minutes | default(60) }}}'
```

## Family heads-up

The card has two parts. **Not on the calendar**: dates, deadlines and things to bring that Claude
found in family email and that the calendar does not show ("Bianca: picture day, Thursday, from
Lincoln Elementary"; "Zoo trip permission slip, due tomorrow, $12"). **Add** puts one on the calendar
(for the people it names), **Got it** or **Done** takes it off. **Coming up**: the next days of the
family calendar. The same "not on the calendar" lines go into everyone's morning digest (a parent needs the kids'
school notes; a person's own come first), and the digest notification mentions the first one.

**What it reads** (Settings › Plugins › Family heads-up, "What to read"):

- **Only a label** (the default): one Gmail label or IMAP folder, `Mantel` unless changed. Make
  the label, then a Gmail filter with the school, coaches and clubs in From (for example
  `@lincoln.k12.mi.us OR coach@example.com OR teamsnap.com OR signupgenius.com`) that applies it.
  Nothing outside the label reaches Mantel.
- **My whole inbox (Claude decides)**: each new message's sender, subject and first 400
  characters go to Claude (`claude-haiku-5-5`) in one batch, which answers which are about the
  family's plans. Only those are read in full.

Either way:

- The folder is opened **read-only** (IMAP `EXAMINE`): nothing is marked read, moved, labelled
  or sent. Only the last 21 days are looked at (`lookBack`), at most 25 new messages a check,
  every 15 minutes (`every`), and each message is read once (remembered by Message-ID).
- **Never-show words** (`neverShow`; by default `your order, order confirmation, shipped, out for
delivery, delivered, tracking number, your package, gift, receipt, invoice, refund, password,
amazon`) are checked in the sender and subject first. A message with one never reaches Claude.
  A word matches at the start of a word, so `gift` also catches `gifts` and `order` alone is not in
  the list (school mail says "order your pictures").
- Claude (`claude-sonnet-5-5`, the Weather quips key) reads the message and its PDF attachments
  with the family's names and the next 60 days of the calendar. It is told to leave out shopping,
  orders, deliveries, gifts and surprises, bills, work and mail between adults; it picks out at
  most 8 things, says who each is for, and whether the calendar already has it (even under another
  title). A change ("practice moved to 6 PM") counts as missing until the calendar shows the new
  time.
- Each time the card or a digest is drawn, the calendar is checked again (same day, a shared word
  other than a name), so something added by hand drops off by itself.
- Without a Claude key the card says so and the mail waits, unread by Mantel, until one is saved.

`POST /api/plugins/headsup/actions/refresh` checks now. Mock mode reads five sample messages
(picture day and a food drive, practice moved, a permission slip, a gift order that the
never-show words drop, an advert Claude skips) without a key.

## Notes

- **Times are the server's local time**, like trash day: run the container with `TZ` set to the
  household's zone (the Unraid template and Dockerfile already do).
- **Sports** reads `site.api.espn.com/apis/site/v2/sports/<sport>/<league>/teams/<team>` and its
  `/schedule` (the team picker reads `/teams` for the league): the JSON espn.com itself loads. It has no key and no published terms; it has been
  stable for years and is what most home dashboards use. If it ever changes, the card says "Not
  reachable" and a schedule link still works.
- **Sky** computes everything locally (the standard sunrise equation, the mean lunar cycle and
  Meeus's season formulas), good to a few minutes for the sun and about a day for the moon.
- **Packages** were looked at and left out: no free source tracks USPS, UPS and FedEx reliably
  without a business account or a paid aggregator (AfterShip, 17TRACK, TrackingMore all need a
  key and limit free use). The capture-by-email inbox (workstream K) is the better feed: a
  shipping email forwarded there could become a card later.

## The contract additions

Blocks gained two optional fields, documented in `docs/plugins.md`:

- `lead`: a large line under the title (the question of the day).
- `input: { action, label, placeholder?, submit, suggestions[] }`: a text box with a button and
  one-tap suggestions; pressing it posts `{ text }` to the plugin's `action` (the poll's Ask).

New icons: `cake heart paw vote trophy school lunch house lock unlock door washer bolt sprout pill
chat sun sunrise sunset moon sparkle send`, and `mail` for Family heads-up.

A row may carry `section` ("Not on the calendar", "Coming up"): the display draws a small heading
above the first row of each section.
