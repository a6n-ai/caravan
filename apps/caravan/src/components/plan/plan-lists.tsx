import { Button } from "@foundry/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@foundry/ui/card";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import type { PlanPage } from "../../shared/console";

type Named = PlanPage["needsPin"][number];

const link = "rounded-sm underline underline-offset-4 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring";

function Item({ row, note, action }: { row: Named; note?: string; action?: ReactNode }) {
  return (
    <li className="flex items-start justify-between gap-3 px-4 py-2">
      <div className="min-w-0">
        {row.address === "" ? <p className="text-muted-foreground">Details removed</p> : <p className="break-words">{row.name}</p>}
        {row.address ? <p className="text-sm break-words text-muted-foreground">{row.address}</p> : null}
        {note ? <p className="text-sm break-words text-muted-foreground">{note}</p> : null}
      </div>
      {action}
    </li>
  );
}

function PlaceButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <Button variant="outline" size="sm" disabled={busy} onClick={onClick}>
      Place on a route
    </Button>
  );
}

function ListCard({ title, description, empty, rows, children }: { title: string; description?: string; empty: string; rows: number; children: ReactNode }) {
  return (
    <Card aria-label={title}>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description ? <CardDescription>{description}</CardDescription> : null}
      </CardHeader>
      <CardContent className="px-0">{rows === 0 ? <p className="px-4 text-sm text-muted-foreground">{empty}</p> : <ul className="divide-y">{children}</ul>}</CardContent>
    </Card>
  );
}

export function NeedsPinCard({ date, rows }: { date: string; rows: Named[] }) {
  return (
    <ListCard
      title="Needs a pin"
      description="These deliveries are left out until they have a pin on the map."
      empty="Every delivery has a pin."
      rows={rows.length}
    >
      {rows.map((r) => (
        <Item key={r.externalId} row={r} />
      ))}
      {rows.length ? (
        <li className="px-4 py-2 text-sm">
          <Link to="/deliveries" search={{ date, pin: "not_found" }} className={link}>
            Show the addresses not found on Deliveries
          </Link>
        </li>
      ) : null}
    </ListCard>
  );
}

export function UnassignedCard({ rows, canPlace, busy, place }: { rows: (Named & { reason: string })[]; canPlace: boolean; busy: boolean; place: (row: Named) => void }) {
  return (
    <ListCard title="Could not be placed" description="No driver could take these within their shifts and limits." empty="Every delivery with a pin is on a route." rows={rows.length}>
      {rows.map((r) => (
        <Item
          key={r.externalId}
          row={r}
          note={r.reason}
          action={canPlace ? <PlaceButton busy={busy} onClick={() => place(r)} /> : undefined}
        />
      ))}
    </ListCard>
  );
}

export function NotOnRouteCard({ rows, canPlace, busy, place }: { rows: Named[]; canPlace: boolean; busy: boolean; place: (row: Named) => void }) {
  return (
    <ListCard title="Not on a route yet" description="Added after the plan was made." empty="Nothing was added since the plan was made." rows={rows.length}>
      {rows.map((r) => (
        <Item
          key={r.externalId}
          row={r}
          action={canPlace ? <PlaceButton busy={busy} onClick={() => place(r)} /> : undefined}
        />
      ))}
    </ListCard>
  );
}
