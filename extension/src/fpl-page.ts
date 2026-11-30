// What the companion runs on FPL Draft's own page, in the page's own world, where FPL Draft's page
// adds your sign-in to its own /api/ calls: the companion never reads, keeps or sends anything that
// signs you in, and FPL Draft sees the same requests its own screens make.
//
// chrome.scripting.executeScript sends each function here as its source, so each must stand alone:
// no imports, nothing from around it, only the page's own globals.

/**
 * Which of the signed-in account's teams is in `league`, as FPL Draft's bootstrap-dynamic says.
 * `patient`, on a page just opened: its app may not have set up the sign-in yet, so it's asked a
 * few more times over a few seconds before taking "not signed in" for an answer.
 */
export async function whoAmI(league: number, patient: boolean) {
  type Dynamic = { player?: unknown; entries?: { id: number; name: string; league_set?: number[] }[] };
  let answered = false;
  for (let tries = patient ? 6 : 1; tries > 0; tries--) {
    try {
      const res = await fetch('/api/bootstrap-dynamic', { cache: 'no-store' });
      if (res.ok) {
        answered = true;
        const d = (await res.json()) as Dynamic;
        if (d.player) {
          const e = (d.entries ?? []).find((x) => (x.league_set ?? []).includes(league));
          return { ok: true, signedIn: true, account: e ? { entry: e.id, name: e.name } : null };
        }
      }
    } catch {
      // FPL Draft didn't answer this time: asked again, while there's time.
    }
    if (tries > 1) await new Promise((r) => setTimeout(r, 1000));
  }
  return answered ? { ok: true, signedIn: false } : { ok: false, error: 'unreachable' };
}
