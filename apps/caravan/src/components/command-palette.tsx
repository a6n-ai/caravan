import { CommandMenu, CommandMenuEmpty, CommandMenuGroup, CommandMenuInput, CommandMenuItem, CommandMenuList } from "@foundry/ui/admin/command-menu";
import { Kbd } from "@foundry/ui/kbd";
import { useNavigate } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { useEffect, useState } from "react";
import type { Shell } from "../shared/console";
import { pagesFor } from "../shared/pages";

const typing = (el: Element | null) => el instanceof HTMLElement && (el.isContentEditable || el.matches("input, textarea, select"));

/** The sidebar's Find button: jumps to any page the person may open. Opens with F or Cmd/Ctrl+K. */
export function CommandPalette({ shell }: { shell: Shell }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      if (e.key.toLowerCase() !== "f" || typing(document.activeElement)) return;
      e.preventDefault();
      setOpen(true);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Find"
        className="flex h-9 w-full items-center gap-2 rounded-(--ui-radius-control) border bg-sidebar px-3 text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
      >
        <Search className="size-4" />
        <span className="flex-1 text-left group-data-[collapsible=icon]:hidden">Find</span>
        <Kbd className="group-data-[collapsible=icon]:hidden">F</Kbd>
      </button>
      <CommandMenu open={open} setOpen={setOpen} title="Find" description="Jump to a page">
        <CommandMenuInput placeholder="Find…" />
        <CommandMenuList>
          <CommandMenuEmpty className="empty:hidden">No results.</CommandMenuEmpty>
          <CommandMenuGroup heading="Pages">
            {pagesFor(shell.roles).map((page) => (
              <CommandMenuItem key={page.to} callback={() => void navigate({ to: page.to })}>
                {page.label}
              </CommandMenuItem>
            ))}
            <CommandMenuItem callback={() => void navigate({ to: "/account" })}>Account</CommandMenuItem>
          </CommandMenuGroup>
        </CommandMenuList>
      </CommandMenu>
    </>
  );
}
