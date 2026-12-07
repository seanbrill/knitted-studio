// What the automations' scheduler needs from the studio: the model on this computer, when an
// automation runs there (lib/local.ts starts it), and word of each run's end.

import type { Store } from "@knitted/core/node";
import { localProvider, localSettings } from "./local";

export function automationDeps() {
  return {
    /** The model on this computer, or null when none is chosen. */
    localProvider: async (s: Store) => (localSettings(s).model ? localProvider(s) : null),
  };
}
