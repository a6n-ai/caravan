import type { RowAction } from "@foundry/ui/admin/row-menu";
import { Badge } from "@foundry/ui/badge";
import { Button } from "@foundry/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@foundry/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@foundry/ui/dropdown-menu";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@foundry/ui/table";
import { MoreHorizontalIcon } from "lucide-react";
import { useEffect, useRef } from "react";
import type { PlanPage, PlanRouteRow, PlanStopRow } from "../../shared/console";
import { CHANGE_TEXT, clock, moveTarget, routeColour, routeLine } from "../../shared/plan-view";

export type StopHandlers = {
  moveTo: (stop: PlanStopRow, from: PlanRouteRow) => void;
  within: (stop: PlanStopRow, route: PlanRouteRow, position: number) => void;
};

// Not the console's RowMenu: it listens for a click, which the keyboard never sends, so a menu opened with Enter did nothing. `onSelect` answers both.
function StopMenu({ actions, label }: { actions: RowAction[]; label: string }) {
  const shown = actions.filter((a) => !a.hidden);
  if (shown.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon" aria-label={label} />}>
        <MoreHorizontalIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {shown.map((a) => (
          <DropdownMenuItem key={a.label} onSelect={a.onSelect}>
            {a.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function StopRow({ stop, route, selected, actions }: { stop: PlanStopRow; route: PlanRouteRow; selected: boolean; actions: RowAction[] }) {
  const row = useRef<HTMLTableRowElement>(null);
  // A pin chosen on the map brings its row into view.
  useEffect(() => {
    if (selected) row.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);
  return (
    <TableRow ref={row} aria-current={selected ? "true" : undefined} className={selected ? "bg-muted" : undefined}>
      <TableCell className="w-10 text-muted-foreground tabular-nums">{stop.position + 1}</TableCell>
      <TableCell className="tabular-nums">{clock(stop.arrival)}</TableCell>
      <TableCell className="whitespace-normal">
        {stop.detailsRemoved ? (
          <span className="text-muted-foreground">Details removed</span>
        ) : (
          <>
            <span className="break-words">{stop.name}</span>
            <span className="block text-sm break-words text-muted-foreground">{stop.address}</span>
          </>
        )}
        {stop.change ? (
          <Badge variant={stop.change === "removed" ? "danger" : "warning"} className="mt-1">
            {CHANGE_TEXT[stop.change]}
          </Badge>
        ) : null}
      </TableCell>
      <TableCell className="w-10 py-0 text-right">
        <StopMenu actions={actions} label={`Stop ${stop.position + 1} of route ${route.driver.label} actions`} />
      </TableCell>
    </TableRow>
  );
}

export function RouteCard({
  route,
  index,
  page,
  selected,
  canWrite,
  busy,
  handlers,
}: {
  route: PlanRouteRow;
  index: number;
  page: PlanPage;
  selected: string | null;
  canWrite: boolean;
  busy: boolean;
  handlers: StopHandlers;
}) {
  // A driver who is no longer active can have stops taken off the route, never added or reordered.
  const readOnly = !page.drivers.some((d) => d.driverId === route.driver.driverId);
  const actionsOf = (stop: PlanStopRow): RowAction[] => {
    if (!canWrite) return [];
    const go = (fn: () => void) => () => {
      if (!busy) fn();
    };
    const up = readOnly ? null : moveTarget(stop.position, route.stops.length, "up");
    const down = readOnly ? null : moveTarget(stop.position, route.stops.length, "down");
    return [
      { label: "Move to another driver", onSelect: go(() => handlers.moveTo(stop, route)) },
      { label: "Move up", hidden: up === null, onSelect: go(() => handlers.within(stop, route, up!)) },
      { label: "Move down", hidden: down === null, onSelect: go(() => handlers.within(stop, route, down!)) },
    ];
  };
  return (
    <Card aria-label={`Route ${route.driver.label}`} aria-busy={busy} className={busy ? "opacity-70" : undefined}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <span aria-hidden="true" className={`inline-block size-3 shrink-0 rounded-full border ${routeColour(index)}`} />
          {route.driver.label}
        </CardTitle>
        <CardDescription>{routeLine(route)}</CardDescription>
        {route.warning ? <p className="text-sm text-warning">{route.warning}</p> : null}
      </CardHeader>
      <CardContent className="px-0 [&_[data-slot=table-container]]:rounded-none [&_[data-slot=table-container]]:ring-0">
        {route.stops.length === 0 ? (
          <p className="px-4 text-sm text-muted-foreground">No stops on this route.</p>
        ) : (
          <Table aria-label={`Stops of route ${route.driver.label}`}>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">#</TableHead>
                <TableHead>Arrives</TableHead>
                <TableHead>Delivery</TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {route.stops.map((s) => (
                <StopRow key={s.externalId} stop={s} route={route} selected={selected === s.externalId} actions={actionsOf(s)} />
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
