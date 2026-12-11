# Architecture

One Worker serves the screens and the API.

| Piece | Holds |
| --- | --- |
| D1 `caravan-db` (`SECURITY_DB`) | People, sessions, organizations, members, invites, API keys |
| Durable Object `OrgDO`, one per organization (`ORG`) | That organization's delivery data: driver profiles, deliveries, looked-up and staff-placed map points, the delivery fields in force, the retention period, the time zone, the start point and the audit log |
| Service binding `RELAY` | Invite and password mail, sent by Relay |
| Workflow `caravan-ops` (`OPS`) | Operator jobs: creating an organization |
| Rate limit `API_LIMIT` | Requests per API key |
| Entrypoint `CaravanRpc` | The deliveries API for apps on the same Cloudflare account |
| `packages/sdk` (`@caravan/sdk`) | The one definition of a delivery, and the client apps use |
| AWS `geo-places` | Map point of an address, asked from the store's alarm |
| R2 `MAPS` (optional) | Protomaps tiles, fonts and sprites for the map; not bound yet. Each `.pmtiles` file at the top of the bucket is one region (a new region is an upload); a tile comes from the first file whose bounds cover it and which holds it |

The saved fields of an organization are kept as numbered versions in its store. `core/check-delivery.ts` judges a
delivery against them and lists fields that are off or retired as `ignored`. `core/delivery-json-schema.ts` writes
the JSON Schema served at `GET /api/v1/schema`, which leaves those fields out, so a schema validator refuses them.

`/api/map/style`, `/api/map/tiles`, `/api/map/glyphs` and `/api/map/sprites` serve the map's style, tiles and assets on this
Worker, readable without a session since they hold no customer data; with no `MAPS` binding (or an unreadable file) the style is an OpenStreetMap raster.

The store has one alarm. It runs the daily clean-up first, then address lookups, and wakes at the earlier of the two
next times it needs.

The store is migrated in numbered scripts (`do/migrations.ts`). Version 4 adds the index `audit_actor` on
`audit_log (actor_kind, actor_id, at)`. The log is never cleaned, so it only grows, and a read for one app must not
scan all of it: both queries behind the connected apps' numbers name the whole index prefix and so read only that
app's lines.

Two store reads feed the console, and both are bounded. `appActivity` answers for at most 100 API key ids, with two
index lookups each: when the key last sent, and how many different deliveries it received or changed since a given
time. `dashboard` counts only the given day's deliveries and addresses, and reads only the newest 200 audit rows
(the service shows the first 10 groups of them), so a long run of one actor's lines shows fewer. Neither returns
customer details.

Names never come from the store, which holds only ids. `services/dashboard.ts` and `services/api-keys.ts` look up
the names of people and API keys in D1, limited to the caller's organization, after the store answers. A person who
left is named "A former member". A revoked key keeps its name. A key that was deleted is named "An app".

A delivery typed in by staff is saved through the same write as an app's, with source `hand`, id `hand_<nanoid>`
and revision 1, and is checked against the fields in force like any other. Staff can later change or remove the
deliveries they made by hand, never an app's. The server sets the revision for those writes (staff do not send one),
so each change counts as the next revision of that delivery. A hand delivery can hold a brand, a window and a load
like an app's. Removing one keeps its details until the retention rule clears them. Because a delivery has one
source, an app cannot change or remove it. A map point placed by staff is kept per building with source `staff` and
is recorded in the log as `pin_fixed`, so it is the one the delivery shows, ahead of a lookup and ahead of a point an
app sent. The clean-up leaves such points alone even when no delivery uses them.

A file import is the third way staff make deliveries, with source `csv`. The browser reads the file, matches its
columns, drops repeated rows and posts up to 500 rows at a time to `services/import-deliveries.ts`. The server does
not trust that work: it parses and judges every row against the fields in force, as it does for a hand delivery, and
answers refused rows by row number and field, never with the value. `checkImportFn` is a dry run with the same
judgement; `importDeliveriesFn` saves through `importByStaff` in the organization's store. Ids are `csv_<order
number>` when the row has one, so importing the file again updates those deliveries; without one the id is `csv_` and
a hash of the row's content, so the same content is the same delivery. Revision is set by the server. A row is skipped
as unchanged when its content hash equals the last import's hash held with the delivery, so the same file again leaves
a staff edit alone and a removed delivery removed; a row whose content changed replaces what is stored, including a
change made by hand, and brings a removed delivery back. An edit of a `csv` delivery keeps that last import hash
(whatever the edit's own content) and skips the hash shortcut, so only the content comparison decides whether the edit
changes anything. A `csv` delivery can be edited and removed by staff like a hand one. An id that belongs to another
source is refused, in both directions, so an import never touches an app's delivery. Order numbers carry no date, so
one that restarts each day names the same delivery: `heldDays(ids)` in the store answers the day each live `csv`
delivery is held on (read-only, at most 500 ids), `checkImportFn` returns `moves`, the number of rows whose id is held
live on a different day, and the preview says that importing moves those deliveries. The audit log holds one line per
delivery saved or removed, with its id, which for a row with an order number is `csv_<order number>`, and no other file
detail. Limits: 1 MB and 2,000 rows a file, checked in the browser; 500 rows a request, checked again on the server.

Each organization has a time zone, kept in its store (UTC while none is chosen). It decides "today", the dashboard's
day, the clean-up day and the times the console shows. An organization without a zone keeps the extra day before
clean-up, because UTC can be a day ahead of where it works. The start point (name, address and pin) is stored per
organization in its store for the route planner.

The Plan page asks an external routing service through `core/planner.ts`: the address in the optional `PLANNER_URL` (for a local Docker engine) when it is set,
else the `PLANNER` service binding:
`POST ${PLANNER_URL}/plan` with a VROOM body, and `GET ${PLANNER_URL}/route/v1/driving/{lng,lat;...}?overview=false`
for OSRM drive times. A plan is a draft until published; `GET /api/v1/routes` (and `listRoutes` on the SDK and
`CaravanRpc`) answers only for a published plan and carries ids, positions, times and the driver, so a draft never
leaves the store, and the Deliveries screen reads each stop's driver the same way (`plannedDriversByStop`).

The `PLANNER` binding (added to `wrangler.jsonc` after the Worker is deployed, see the planner RUNBOOK) reaches the `caravan-planner` Worker (`apps/planner`): it has no route, `workers_dev` or preview URL and forwards every request to the Durable Object `PlannerContainer` named `ontario`, which starts the OSRM and VROOM image (`enableInternet: false`), waits for `/health` on port 8080 (up to 45 s, else 503 `starting`; once healthy it is not probed again until the container exits or a forward fails) and forwards `POST /plan`, `GET /route/...` and `GET /health` to it (any other path is 404 without starting the container); the same image runs under `docker run` for `PLANNER_URL`.

A driver added by name has no login: the store keeps it under a `pen_` id with its name and note, and the Drivers
screen lists it as "No login yet" until "Link to a person" moves it onto a signed-in driver's id.

Known limits: the dashboard counts only today. The store lists a day's deliveries without a row cap; only the
Deliveries screen stops at 500.

Each organization's store is placed once, in the `region` given when the organization is created.
`caravan-db` is shared by all of them and lives in eastern North America.

## Layers

`shared` < `core` < `do` < `services` < `jobs`, in `apps/caravan/src`.

- `map/` is server only (the `/api/map/*` routes read the optional `MAPS` bucket through `cloudflare:workers`); screens never import it.
- `services/` applies the role rules and scopes every read and write to one organization.
- `console/ops.ts` and `console/session-ops.ts` are what the screens can do; each checks the caller.
- `console/*.fns.ts` expose those to the browser. Screens import only these, `components/` and `shared/`.

`apps/caravan/test/ui-boundary.test.ts` enforces the last rule.

## Rules that must stay true

- The organization id comes from the caller's session or API key, never from input.
- Sign-up is closed. Organizations come from the seed; people come from invites.
- Nobody grants access wider than their own.
- Nothing assumes a country, a postal code or a kind of goods.
- A removed delivery keeps its row, so a late change cannot bring it back.
- A delivery is checked against the organization's fields inside the same write that stores it, so the version it
  records is the one that judged it. Fields are never deleted, only retired.
- Always required (`externalId`, `revision`, `date`, `address.line`) and always honoured (`messages`) are not settings.
- Each delivery has one source, and only that source may change or remove it. Revisions are compared within a source.
- A daily alarm clears the details of deliveries past the retention period; a delivery keeps its id, revision,
  date and source. Future dates are never cleared. For an address where staff placed the pin, the address and the pin
  are kept, without a name or anything else, so nobody fixes the same address twice.
- The audit log holds no customer details and is never cleaned up. No activity line holds a customer detail or a
  delivery id: the console reads only when, who, what and how many.
- A delivery added by hand has source `hand`, so no app can change or remove it; staff can change or remove it, and
  the server sets the revision.
- A delivery imported from a file has source `csv` and an id that starts `csv_`; the same rules hold, and the server
  judges every row again whatever the browser sent.
- A failed lookup stays "pending" and is tried again after a wait that doubles each time (2 minutes, then 4, up to 6
  hours). After 10 failures in a row it becomes "not found" and is not tried again; staff can still place the pin.
  An address AWS cannot read is "not found" at once.
