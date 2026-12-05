/**
 * Row editors for the plugin pack's setup lists (birthdays, pets, habits, a weekly lunch menu,
 * no-school days). The field still stores the same text the plugin reads ("Mia 2015-03-14;
 * Grandma 03-02"); this turns it into rows with date and time pickers and writes it back, so
 * nobody has to learn the format. Entries it cannot read stay as typed, flagged in amber, and
 * "Type it instead" shows the plain box for pasting a long list.
 */
import {
  SPORTS_LEAGUES,
  daysInMonth,
  readRows,
  rowProblem,
  writeRows,
  type BirthdayRow,
  type ClosureRow,
  type DataLinkRow,
  type FeedRow,
  type TeamRow,
  type HabitRow,
  type HabitUnit,
  type PetRow,
  type RowsByFormat,
  type SetupRowFormat,
  type WeekMenuRow,
} from '@mantel/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '../../../lib/api';
import { TextInput } from '../controls';

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const BLANK: { [F in SetupRowFormat]: () => RowsByFormat[F] } = {
  birthdays: () => ({ name: '', month: 0, day: 0, year: null, anniversary: false }),
  pets: () => ({ pet: '', jobs: [{ label: '', time: '' }] }),
  habits: () => ({ name: '', every: 1, unit: 'weeks', person: '' }),
  weekMenu: () => ({ day: 6, lunch: '' }),
  closures: () => ({ from: '', to: '', name: '' }),
  teams: () => ({ league: '', team: '' }),
  feeds: () => ({ name: '', url: '' }),
  dataLinks: () => ({ label: '', url: '', path: '', unit: '' }),
};

/** One-tap feeds people reach for (the News feeds plugin). */
const FEED_SUGGESTIONS: FeedRow[] = [
  { name: 'Word of the day', url: 'https://www.merriam-webster.com/wotd/feed/rss2' },
  { name: 'NPR', url: 'https://feeds.npr.org/1001/rss.xml' },
  { name: 'BBC News', url: 'https://feeds.bbci.co.uk/news/rss.xml' },
  { name: 'NASA', url: 'https://www.nasa.gov/feed/' },
];

const ADD_LABEL: Record<SetupRowFormat, string> = {
  birthdays: 'Add a birthday',
  pets: 'Add a pet',
  habits: 'Add a habit',
  weekMenu: 'Add the weekend',
  closures: 'Add a day off',
  teams: 'Add a team',
  feeds: 'Add a feed',
  dataLinks: 'Add a link',
};

/** A row is worth keeping in the editor (and worth warning about) once anything is typed. */
const touched = (format: SetupRowFormat, row: unknown) =>
  JSON.stringify(row) !== JSON.stringify(BLANK[format]());

export function RowsInput<F extends SetupRowFormat>({
  format,
  plugin,
  label,
  value,
  placeholder,
  onChange,
  onIssue,
}: {
  format: F;
  /** The plugin the field belongs to, for choices it offers (Sports: a league's teams). */
  plugin: string;
  label: string;
  value: string;
  placeholder?: string;
  onChange: (v: string) => void;
  /** Why the list cannot be saved yet (a half-filled row, an entry it cannot read); null when fine. */
  onIssue: (issue: string | null) => void;
}) {
  const [state, setState] = useState(() => readRows(format, value));
  const [asText, setAsText] = useState(false);
  // The text this editor last wrote: a different value means someone else changed it (a reset).
  const wrote = useRef(value);
  useEffect(() => {
    if (value !== wrote.current) {
      wrote.current = value;
      setState(readRows(format, value));
    }
  }, [value, format]);

  const rows = state.rows as Array<RowsByFormat[F]>;
  const problems = rows.map((r) => (touched(format, r) ? rowProblem(format, r) : null));
  const firstProblem =
    problems.find(Boolean) ??
    (state.unread.length ? `Mantel cannot read “${state.unread[0]}”. Fix it or remove it.` : null);
  useEffect(() => onIssue(asText ? null : (firstProblem ?? null)), [firstProblem, asText, onIssue]);

  const commit = (nextRows: Array<RowsByFormat[F]>, unread = state.unread) => {
    setState({ rows: nextRows, unread } as typeof state);
    const text = writeRows(format, nextRows, unread);
    wrote.current = text;
    if (text !== value) onChange(text);
  };
  const update = (i: number, row: RowsByFormat[F]) =>
    commit(rows.map((r, j) => (j === i ? row : r)));
  const remove = (i: number) => commit(rows.filter((_, j) => j !== i));

  if (asText)
    return (
      <div className="rows">
        <textarea
          className="set-input rows-text"
          aria-label={label}
          value={value}
          placeholder={placeholder}
          rows={4}
          spellCheck={false}
          onChange={(e) => onChange(e.target.value)}
        />
        <button
          type="button"
          className="set-linkbtn"
          onClick={() => {
            setState(readRows(format, value));
            wrote.current = value;
            setAsText(false);
          }}
        >
          Back to rows
        </button>
      </div>
    );

  const weekendShown = format === 'weekMenu' && rows.some((r) => (r as WeekMenuRow).day === 6);

  return (
    <div className="rows" role="group" aria-label={label}>
      {rows.length === 0 && state.unread.length === 0 && (
        <p className="set-hint rows-empty">Nothing yet.</p>
      )}
      {rows.map((row, i) => (
        <RowShell
          key={i}
          flat={format === 'weekMenu'}
          tall={format === 'pets' || format === 'dataLinks'}
          problem={problems[i] ?? null}
          onRemove={format === 'weekMenu' ? null : () => remove(i)}
          removeLabel={`Remove row ${i + 1}`}
        >
          {format === 'birthdays' && (
            <BirthdayFields row={row as BirthdayRow} onChange={(r) => update(i, r as never)} />
          )}
          {format === 'pets' && (
            <PetFields row={row as PetRow} onChange={(r) => update(i, r as never)} />
          )}
          {format === 'habits' && (
            <HabitFields row={row as HabitRow} onChange={(r) => update(i, r as never)} />
          )}
          {format === 'weekMenu' && (
            <MenuFields row={row as WeekMenuRow} onChange={(r) => update(i, r as never)} />
          )}
          {format === 'closures' && (
            <ClosureFields row={row as ClosureRow} onChange={(r) => update(i, r as never)} />
          )}
          {format === 'teams' && (
            <TeamFields
              plugin={plugin}
              row={row as TeamRow}
              onChange={(r) => update(i, r as never)}
            />
          )}
          {format === 'feeds' && (
            <FeedFields row={row as FeedRow} onChange={(r) => update(i, r as never)} />
          )}
          {format === 'dataLinks' && (
            <DataLinkFields row={row as DataLinkRow} onChange={(r) => update(i, r as never)} />
          )}
        </RowShell>
      ))}
      {state.unread.map((text, i) => (
        <RowShell
          key={`u${i}`}
          problem="Mantel cannot read this one. Fix it, or remove it and add it as a row."
          onRemove={() =>
            commit(
              rows,
              state.unread.filter((_, j) => j !== i),
            )
          }
          removeLabel={`Remove “${text}”`}
        >
          <TextInput
            label="Entry as typed"
            value={text}
            className="grow"
            onChange={(v) => {
              const unread = state.unread.map((u, j) => (j === i ? v : u));
              // Once it reads, it becomes a proper row.
              const read = readRows(format, v);
              if (read.rows.length && !read.unread.length && format !== 'weekMenu')
                commit(
                  [...rows, ...read.rows] as Array<RowsByFormat[F]>,
                  unread.filter((_, j) => j !== i),
                );
              else commit(rows, unread);
            }}
          />
        </RowShell>
      ))}
      {format === 'feeds' && (
        <div className="set-chips rows-suggest" role="group" aria-label="Popular feeds">
          {FEED_SUGGESTIONS.filter((f) => !rows.some((r) => (r as FeedRow).url === f.url)).map(
            (f) => (
              <button
                key={f.url}
                type="button"
                onClick={() => commit([...rows, f as RowsByFormat[F]])}
              >
                + {f.name}
              </button>
            ),
          )}
        </div>
      )}
      <div className="rows-foot">
        {!(format === 'weekMenu' && weekendShown) && (
          <button
            type="button"
            className="set-btn sm"
            onClick={() =>
              commit(
                format === 'weekMenu'
                  ? ([...rows, { day: 6, lunch: '' }, { day: 0, lunch: '' }] as Array<
                      RowsByFormat[F]
                    >)
                  : [...rows, BLANK[format]()],
              )
            }
          >
            + {ADD_LABEL[format]}
          </button>
        )}
        <button type="button" className="set-linkbtn" onClick={() => setAsText(true)}>
          Type it instead
        </button>
      </div>
    </div>
  );
}

function RowShell({
  children,
  flat,
  tall,
  problem,
  onRemove,
  removeLabel,
}: {
  children: ReactNode;
  flat?: boolean;
  /** Several lines (a pet and its jobs): the remove button sits at the top. */
  tall?: boolean;
  problem: string | null;
  onRemove: (() => void) | null;
  removeLabel: string;
}) {
  return (
    <div className={`rows-row${flat ? ' flat' : ''}${tall ? ' tall' : ''}${problem ? ' bad' : ''}`}>
      <div className="rows-fields">{children}</div>
      {onRemove && (
        <button
          type="button"
          className="rows-x"
          aria-label={removeLabel}
          title="Remove"
          onClick={onRemove}
        >
          ×
        </button>
      )}
      {problem && <span className="set-invalid rows-problem">{problem}</span>}
    </div>
  );
}

function BirthdayFields({
  row,
  onChange,
}: {
  row: BirthdayRow;
  onChange: (r: BirthdayRow) => void;
}) {
  const days = row.month ? daysInMonth(row.month) : 31;
  return (
    <>
      <TextInput
        label="Name"
        placeholder="Name"
        value={row.name}
        className="grow"
        onChange={(name) => onChange({ ...row, name })}
      />
      <select
        className="set-input"
        aria-label="Month"
        value={row.month || ''}
        onChange={(e) => onChange({ ...row, month: Number(e.target.value) || 0 })}
      >
        <option value="">Month</option>
        {MONTHS.map((m, i) => (
          <option key={m} value={i + 1}>
            {m}
          </option>
        ))}
      </select>
      <select
        className="set-input"
        aria-label="Day"
        value={row.day || ''}
        onChange={(e) => onChange({ ...row, day: Number(e.target.value) || 0 })}
      >
        <option value="">Day</option>
        {Array.from({ length: days }, (_, i) => (
          <option key={i} value={i + 1}>
            {i + 1}
          </option>
        ))}
      </select>
      <input
        className="set-input rows-year tnum"
        aria-label="Year (optional)"
        placeholder="Year"
        inputMode="numeric"
        maxLength={4}
        value={row.year ?? ''}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
          onChange({ ...row, year: digits ? Number(digits) : null });
        }}
      />
      <label className="rows-check">
        <input
          type="checkbox"
          checked={row.anniversary}
          onChange={(e) => onChange({ ...row, anniversary: e.target.checked })}
        />
        Anniversary
      </label>
    </>
  );
}

function PetFields({ row, onChange }: { row: PetRow; onChange: (r: PetRow) => void }) {
  const setJob = (i: number, job: PetRow['jobs'][number]) =>
    onChange({ ...row, jobs: row.jobs.map((j, k) => (k === i ? job : j)) });
  return (
    <div className="rows-pet">
      <TextInput
        label="Pet’s name"
        placeholder="Pet’s name"
        value={row.pet}
        onChange={(pet) => onChange({ ...row, pet })}
      />
      <div className="rows-jobs">
        {row.jobs.map((job, i) => (
          <div className="rows-job" key={i}>
            <TextInput
              label={`Job ${i + 1}`}
              placeholder="Breakfast, walk, meds…"
              value={job.label}
              className="grow"
              onChange={(label) => setJob(i, { ...job, label })}
            />
            <input
              className="set-input tnum rows-time"
              type="time"
              aria-label={`Job ${i + 1} time (optional)`}
              value={job.time}
              onChange={(e) => setJob(i, { ...job, time: e.target.value.slice(0, 5) })}
            />
            {job.time && (
              <button
                type="button"
                className="set-linkbtn"
                aria-label={`Job ${i + 1}: any time today`}
                title="Any time today"
                onClick={() => setJob(i, { ...job, time: '' })}
              >
                Clear
              </button>
            )}
            {row.jobs.length > 1 && (
              <button
                type="button"
                className="rows-x"
                aria-label={`Remove job ${i + 1}`}
                title="Remove job"
                onClick={() => onChange({ ...row, jobs: row.jobs.filter((_, k) => k !== i) })}
              >
                ×
              </button>
            )}
          </div>
        ))}
        <button
          type="button"
          className="set-linkbtn"
          onClick={() => onChange({ ...row, jobs: [...row.jobs, { label: '', time: '' }] })}
        >
          + Add a job
        </button>
      </div>
    </div>
  );
}

function HabitFields({ row, onChange }: { row: HabitRow; onChange: (r: HabitRow) => void }) {
  return (
    <>
      <TextInput
        label="Habit"
        placeholder="Water the plants"
        value={row.name}
        className="grow"
        onChange={(name) => onChange({ ...row, name })}
      />
      <span className="rows-word">every</span>
      <input
        className="set-input rows-num tnum"
        aria-label="How many"
        inputMode="numeric"
        value={row.every || ''}
        onChange={(e) => {
          const n = Number(e.target.value.replace(/\D/g, '').slice(0, 3));
          onChange({ ...row, every: n });
        }}
      />
      <select
        className="set-input"
        aria-label="Days, weeks or months"
        value={row.unit}
        onChange={(e) => onChange({ ...row, unit: e.target.value as HabitUnit })}
      >
        <option value="days">{row.every === 1 ? 'day' : 'days'}</option>
        <option value="weeks">{row.every === 1 ? 'week' : 'weeks'}</option>
        <option value="months">{row.every === 1 ? 'month' : 'months'}</option>
      </select>
      <TextInput
        label="For (optional)"
        placeholder="For anyone"
        value={row.person}
        className="rows-person"
        onChange={(person) => onChange({ ...row, person })}
      />
    </>
  );
}

function MenuFields({ row, onChange }: { row: WeekMenuRow; onChange: (r: WeekMenuRow) => void }) {
  return (
    <>
      <span className="rows-day">{DAYS[row.day]}</span>
      <TextInput
        label={`${DAYS[row.day]} lunch`}
        placeholder="No menu"
        value={row.lunch}
        className="grow"
        onChange={(lunch) => onChange({ ...row, lunch })}
      />
    </>
  );
}

function ClosureFields({ row, onChange }: { row: ClosureRow; onChange: (r: ClosureRow) => void }) {
  return (
    <>
      <input
        className="set-input tnum"
        type="date"
        aria-label="First day off"
        value={row.from}
        onChange={(e) => onChange({ ...row, from: e.target.value })}
      />
      <span className="rows-word">to</span>
      <input
        className="set-input tnum"
        type="date"
        aria-label="Last day off (optional)"
        value={row.to}
        min={row.from || undefined}
        onChange={(e) => onChange({ ...row, to: e.target.value })}
      />
      <TextInput
        label="What it is"
        placeholder="No school"
        value={row.name}
        className="grow"
        onChange={(name) => onChange({ ...row, name })}
      />
    </>
  );
}

/** A league, then its teams as ESPN lists them (fetched through the plugin). */
function TeamFields({
  plugin,
  row,
  onChange,
}: {
  plugin: string;
  row: TeamRow;
  onChange: (r: TeamRow) => void;
}) {
  const [teams, setTeams] = useState<Array<{ value: string; label: string }> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!row.league) return;
    let live = true;
    setTeams(null);
    setFailed(false);
    api
      .call('pluginOptions', { params: { id: plugin, name: 'teams' }, query: { q: row.league } })
      .then((r) => live && setTeams(r.options))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [plugin, row.league]);
  const known = teams?.some((t) => t.value === row.team);
  return (
    <>
      <select
        className="set-input"
        aria-label="League"
        value={row.league}
        onChange={(e) => onChange({ league: e.target.value, team: '' })}
      >
        <option value="">League</option>
        {SPORTS_LEAGUES.map((l) => (
          <option key={l.value} value={l.value}>
            {l.label}
          </option>
        ))}
        {row.league && !SPORTS_LEAGUES.some((l) => l.value === row.league) && (
          <option value={row.league}>{row.league}</option>
        )}
      </select>
      {failed || (teams && teams.length === 0) ? (
        // ESPN not reachable: the team's short name from its espn.com address still works.
        <TextInput
          label="Team"
          placeholder="Team, like det"
          value={row.team}
          className="grow"
          onChange={(team) => onChange({ ...row, team })}
        />
      ) : (
        <select
          className="set-input grow"
          aria-label="Team"
          value={row.team}
          disabled={!row.league || !teams}
          onChange={(e) => onChange({ ...row, team: e.target.value })}
        >
          <option value="">
            {!row.league ? 'Team' : teams ? 'Pick the team' : 'Loading teams…'}
          </option>
          {row.team && teams && !known && <option value={row.team}>{row.team}</option>}
          {(teams ?? []).map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      )}
    </>
  );
}

function FeedFields({ row, onChange }: { row: FeedRow; onChange: (r: FeedRow) => void }) {
  return (
    <>
      <TextInput
        label="Feed name"
        placeholder="Name (optional)"
        value={row.name}
        className="rows-person"
        onChange={(name) => onChange({ ...row, name })}
      />
      <TextInput
        label="Feed link"
        placeholder="https://…/feed.xml"
        type="url"
        inputMode="url"
        value={row.url}
        className="grow"
        onChange={(url) => onChange({ ...row, url })}
      />
    </>
  );
}

function DataLinkFields({
  row,
  onChange,
}: {
  row: DataLinkRow;
  onChange: (r: DataLinkRow) => void;
}) {
  return (
    <div className="rows-pet">
      <div className="rows-job">
        <TextInput
          label="Name"
          placeholder="Pool temperature"
          value={row.label}
          className="grow"
          onChange={(label) => onChange({ ...row, label })}
        />
        <TextInput
          label="Unit (optional)"
          placeholder="Unit, like °F"
          value={row.unit}
          className="rows-unit"
          onChange={(unit) => onChange({ ...row, unit })}
        />
      </div>
      <TextInput
        label="Link"
        placeholder="https://… (JSON or plain text)"
        type="url"
        inputMode="url"
        value={row.url}
        onChange={(url) => onChange({ ...row, url })}
      />
      <TextInput
        label="Where the value is (optional)"
        placeholder="Where in the JSON, like main.temp (empty for plain text)"
        value={row.path}
        onChange={(path) => onChange({ ...row, path })}
      />
    </div>
  );
}
