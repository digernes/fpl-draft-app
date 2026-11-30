// Lists put in order by dragging, with a mouse or a finger alike (pointer events: the browser's own
// drag and drop doesn't work with touch on phones). A list is marked `data-drag-list` with the
// action to run (actions.ts) once a row is dropped elsewhere, which gets "<from>:<to>"; its rows
// are `data-drag-item`, each with a `data-drag-handle` to take hold of. While a row is dragged it
// follows the pointer and the others make room; nothing is redrawn until it's dropped.

import { runAction } from './actions.ts';

/** Where a row dragged from `from` lands, given every row's middle (as they stood before) and where the dragged row's middle is now. */
export function dropIndex(middles: number[], from: number, at: number) {
  let to = from;
  for (let i = 0; i < middles.length; i++) {
    if (i < from && at < middles[i]) return i;
    if (i > from && at > middles[i]) to = i;
  }
  return to;
}

/** The order once the row at `from` is moved to `to`. */
export function moved<T>(list: T[], from: number, to: number): T[] {
  const out = [...list];
  const [item] = out.splice(from, 1);
  out.splice(to, 0, item);
  return out;
}

/**
 * The whole list once a row of only some of it (`shown`, in the same order) is moved from `from` to
 * `to` among those: it lands just before the row it took the place of, or just after when it went
 * down, and the rows not shown stay where they were among the rest.
 */
export function movedWithin<T>(list: T[], shown: T[], from: number, to: number): T[] {
  const [item, target] = [shown[from], shown[to]];
  if (item === undefined || target === undefined || from === to) return list;
  const out = list.filter((x) => x !== item);
  out.splice(out.indexOf(target) + (to > from ? 1 : 0), 0, item);
  return out;
}

export function bindDragLists() {
  document.addEventListener('pointerdown', (event) => {
    const handle = (event.target as Element).closest?.('[data-drag-handle]');
    const row = handle?.closest<HTMLElement>('[data-drag-item]');
    const list = row?.closest<HTMLElement>('[data-drag-list]');
    if (!handle || !row || !list || event.button !== 0) return;
    event.preventDefault();
    const rows = [...list.querySelectorAll<HTMLElement>('[data-drag-item]')];
    const from = rows.indexOf(row);
    const rects = rows.map((r) => r.getBoundingClientRect());
    const middles = rects.map((r) => r.top + r.height / 2);
    const height = rects[from].height;
    const startY = event.clientY;
    let to = from;
    row.classList.add('dragging');
    (handle as HTMLElement).setPointerCapture?.(event.pointerId);
    const move = (e: PointerEvent) => {
      const dy = e.clientY - startY;
      row.style.transform = `translateY(${dy}px)`;
      to = dropIndex(middles, from, middles[from] + dy);
      rows.forEach((r, i) => {
        if (i === from) return;
        const shift = i > from && i <= to ? -height : i < from && i >= to ? height : 0;
        r.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    };
    const end = () => {
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', end);
      document.removeEventListener('pointercancel', end);
      row.classList.remove('dragging');
      for (const r of rows) r.style.transform = '';
      if (to === from) return;
      const drop = document.createElement('span');
      drop.dataset.action = list.dataset.dragList;
      drop.dataset.value = `${from}:${to}`;
      runAction(drop);
    };
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', end);
    document.addEventListener('pointercancel', end);
  });
}
