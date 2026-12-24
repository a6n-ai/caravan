import type { ConsoleRouter } from "@foundry/ui/admin/router";
import { Link, useLocation, useNavigate, useSearch } from "@tanstack/react-router";

// The TanStack glue lives here so the Foundry console kit stays free of any framework.
export const tanstackConsoleRouter: ConsoleRouter = {
  // The console owns aria-current. Exact matching stops TanStack marking a parent item current on child pages.
  Link: ({ to, search, replace, ref, ...rest }) => (
    <Link ref={ref} to={to as never} search={search as never} replace={replace} activeOptions={{ exact: true }} activeProps={{}} {...rest} />
  ),
  useSearch: () => useSearch({ strict: false }) as Record<string, unknown>,
  usePathname: () => useLocation().pathname,
  useNavigate: () => {
    const navigate = useNavigate();
    return ({ to, search, replace }) => void navigate({ to: to ?? ".", search: search as never, replace });
  },
};
