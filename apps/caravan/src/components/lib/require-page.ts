import { redirect } from "@tanstack/react-router";
import type { Shell } from "../../shared/console";
import { pagesFor, type ConsolePath } from "../../shared/pages";

/** Convenience only: every server call checks its own permission. */
export function requirePage(shell: Shell, path: ConsolePath): void {
  if (!pagesFor(shell.roles).some((page) => page.to === path)) throw redirect({ to: "/" });
}
