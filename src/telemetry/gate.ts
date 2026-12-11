/**
 * Getting a pilot through the door: the rules for a name at the start of the
 * game. A name is the whole account, so the two ways in are kept apart:
 *
 *  - a new pilot takes a name nobody has;
 *  - a returning pilot gives the name they have.
 *
 * A new pilot who picks a name in use is refused and told both ways on. A
 * returning pilot whose name is not known is told so, not given a fresh
 * account under a typing mistake.
 */

import { pilotName } from './upload';

export type GateMode = 'create' | 'login';

export type GateResult =
  | { ok: true; name: string; text: string }
  | {
      ok: false;
      text: string;
      /** The other way in is probably what the pilot wants. */
      suggest?: GateMode;
      /** The database could not be asked. The game may be flown without recording. */
      unreachable?: boolean;
    };

/** What the gate needs of the flight database. */
export interface PilotBook {
  /** Put a name in. 'exists' if it was there already. */
  registerPilot(username: string): Promise<'new' | 'exists'>;
  /** Is the name there? null if this database cannot say. */
  pilotExists(username: string): Promise<boolean | null>;
}

export const NAME_RULE = '3 to 20 letters, digits, _ or -. Capitals are turned into small letters.';

export async function enterAs(book: PilotBook, mode: GateMode, typed: string): Promise<GateResult> {
  const name = pilotName(typed);
  if (!name) return { ok: false, text: `That cannot be a pilot name. ${NAME_RULE}` };
  try {
    if (mode === 'create') {
      if ((await book.registerPilot(name)) === 'new') return { ok: true, name, text: `Welcome, ${name}.` };
      return { ok: false, suggest: 'login', text: `The name ${name} is taken. If it is yours, choose "I already have a name". If not, pick a different one.` };
    }
    const there = await book.pilotExists(name);
    if (there === true) return { ok: true, name, text: `Welcome back, ${name}.` };
    if (there === false) return { ok: false, suggest: 'create', text: `There is no pilot called ${name}. Check the spelling, or choose "New pilot" to start under that name.` };
    // A database that cannot answer the question: the only way to find out is to try to add the name.
    if ((await book.registerPilot(name)) === 'exists') return { ok: true, name, text: `Welcome back, ${name}.` };
    return { ok: true, name, text: `There was no pilot called ${name} until now, so one has been created. If you mistyped your own name, change pilot and enter it again.` };
  } catch {
    return { ok: false, unreachable: true, text: 'The flight database could not be reached, so the name could not be checked. Check your connection and try again.' };
  }
}
