// The FPL Draft team linked on this device: the Draft League companion (fpl-extension.ts) asks FPL
// Draft, where you're signed in, which of your teams is in this league, and this keeps only its id.
// Nothing that signs you in to FPL Draft ever reaches this site.

import { onAction } from './actions.ts';
import { mgr } from './lookups.ts';
import { renderView } from './render.ts';
import { store } from './state.ts';

const LINK = 'draft.fplLink';

/** The team this device is linked to, while it's one of this league's. */
export const linkedEntry = (): number | null => {
  const id = Number(store.get(LINK, ''));
  return id && mgr(id) ? id : null;
};

/** Keeps `id` as this device's team, or forgets it with null. */
export const keepLink = (id: number | null) => store.set(LINK, id ? String(id) : '');

/** How linking went, for the Account page to say. */
export const linking = { note: null as { text: string; ok: boolean } | null };

onAction('fpl-unlink', () => {
  keepLink(null);
  linking.note = { text: 'Unlinked on this device.', ok: true };
  renderView();
});
