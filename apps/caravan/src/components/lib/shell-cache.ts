import { createSessionCache } from "@foundry/navigation/session-cache";
import { getShell } from "../../console/shell.fns";
import type { Shell } from "../../shared/console";

// Set by the console layout; a background check that finds a changed or ended session reloads the page's guard.
let reload = () => {};
export const onShellChange = (fn: () => void) => {
  reload = fn;
};

// Someone without a workspace may be given one at any moment, so that answer is asked for again each time.
export const shellCache = createSessionCache<Shell>({ load: () => getShell(), onChange: () => reload(), complete: (shell) => !!shell.organization });
