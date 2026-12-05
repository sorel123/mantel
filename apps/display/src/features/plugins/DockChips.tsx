import type { PluginManifest } from '@mantel/shared';
import { SheetHeader, useOverlay } from '../../app/overlay';
import { BlocksView, Countdown } from './Blocks';
import { PluginIcon } from './icons';
import { usePluginOn } from './PluginCard';
import {
  dockChipOf,
  useChipHandler,
  usePluginBlocks,
  usePluginChip,
  usePluginManifests,
} from './store';
import './plugins.css';

/** The chips plugins put in the dock, right of the clock (`contributes.dockChip`). */
export function PluginChips() {
  const on = usePluginOn();
  const list = usePluginManifests().filter((m) => dockChipOf(m) && on(m.id));
  if (!list.length) return null;
  // One tray, so several chips read as a group rather than a row of separate buttons.
  return (
    <span className="ptray">
      {list.map((m) => (
        <Chip key={m.id} manifest={m} />
      ))}
    </span>
  );
}

function Chip({ manifest }: { manifest: PluginManifest }) {
  const def = dockChipOf(manifest)!;
  const overlay = useOverlay();
  const { value } = usePluginChip(manifest.id, def.data);
  const handler = useChipHandler(manifest.id);
  const chip = value ?? def.idle ?? null;
  if (!chip) return null;
  const open = def.sheet
    ? () =>
        overlay.openSheet(
          (close) => (
            <>
              <SheetHeader title={manifest.name} onClose={close} />
              <SheetBody id={manifest.id} name={def.sheet!} />
            </>
          ),
          { label: manifest.name },
        )
    : handler;
  return (
    <button
      type="button"
      className="pchip"
      data-tone={chip.tone}
      data-plugin={manifest.id}
      aria-label={chip.label ?? chip.text}
      onClick={open}
      disabled={!open}
    >
      <PluginIcon name={chip.icon} />
      {(chip.tone === 'warn' || chip.tone === 'good') && <i className="pdot" aria-hidden="true" />}
      {chip.countdownTo && (
        <b>
          <Countdown to={chip.countdownTo} />
        </b>
      )}
      {chip.text && <span>{chip.text}</span>}
    </button>
  );
}

function SheetBody({ id, name }: { id: string; name: string }) {
  const { value, loaded, error } = usePluginBlocks(id, name);
  if (!value)
    return <p className="pb-empty">{!loaded ? 'Loading…' : (error ?? 'Nothing to show.')}</p>;
  return <BlocksView plugin={id} blocks={value} variant="sheet" hideTitle />;
}
