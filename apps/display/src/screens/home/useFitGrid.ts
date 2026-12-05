import { useLayoutEffect, useRef, useState } from 'react';

/** Grid row unit for the packed room grid (px); cards span as many as their height needs. */
export const PACK_ROW = 2;
/** Space under each card in the packed grid (the grid's own row gap is 0). */
export const PACK_GAP = 16;

/** Rows a card of height `h` spans in the packed grid, its gap included. */
export const packSpan = (h: number, row = PACK_ROW, gap = PACK_GAP) =>
  Math.max(1, Math.ceil((h + gap) / row));

/**
 * Packs the Home room grid like a masonry wall and tightens it when it still overflows.
 *
 * The room grid used to line its cards up in rows, so one tall card (a garage with four
 * switches) made its whole row as tall, and the last row slid under the dock. Here each card
 * spans just the rows its own height needs, so a column of short cards closes up. If the cards
 * still don't fit, `tight` turns on (smaller tiles and gaps; home.css). It turns off again only
 * when there is clearly room, so it doesn't flicker at the edge.
 */
export function useFitGrid(enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [tight, setTight] = useState(false);
  const tightRef = useRef(false);
  tightRef.current = tight;

  useLayoutEffect(() => {
    const grid = ref.current;
    if (!grid || typeof ResizeObserver === 'undefined') return;
    if (!enabled) {
      grid.classList.remove('packed', 'fits');
      // Arrange lays the cards out in plain rows from the top: start there, not wherever the
      // packed grid was scrolled to (a card half above the edge can't be picked up).
      grid.scrollTop = 0;
      for (const s of grid.querySelectorAll<HTMLElement>(':scope > .hm-slot'))
        s.style.gridRowEnd = '';
      return;
    }
    grid.classList.add('packed');
    let frame = 0;
    const pack = () => {
      frame = 0;
      const slots = grid.querySelectorAll<HTMLElement>(':scope > .hm-slot');
      for (const s of slots) s.style.gridRowEnd = `span ${packSpan(s.offsetHeight)}`;
      // The bottom of the lowest card against the visible height.
      let bottom = 0;
      for (const s of slots) bottom = Math.max(bottom, s.offsetTop + s.offsetHeight);
      const room = grid.clientHeight;
      grid.classList.toggle('fits', bottom <= room);
      if (!tightRef.current && bottom > room + 4) setTight(true);
      else if (tightRef.current && bottom < room * 0.8) setTight(false);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(pack);
    };
    const ro = new ResizeObserver(schedule);
    const watch = () => {
      ro.disconnect();
      ro.observe(grid);
      for (const s of grid.querySelectorAll<HTMLElement>(':scope > .hm-slot')) ro.observe(s);
    };
    watch();
    // Cards come and go (allow-list, hide, arrange): watch the new ones too.
    const mo = new MutationObserver(() => {
      watch();
      schedule();
    });
    mo.observe(grid, { childList: true });
    schedule();
    return () => {
      ro.disconnect();
      mo.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [enabled]);

  return { ref, tight };
}
