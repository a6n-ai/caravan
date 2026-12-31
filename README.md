# Caravan

Delivery planning for client organizations. One Cloudflare Worker (`apps/caravan`, TanStack Start).

Built so far: invite-only sign-in, roles (owner, admin, dispatcher, driver), members, driver profiles,
organization API keys, an API and SDK for deliveries with address lookup, Settings for what a delivery holds and
how long customer details are kept, and a console with a dashboard, a deliveries screen, a Plan page and connected apps.
The driver's route page and proof of delivery are not built yet.

## Run it locally

Needs Node 22.18 or newer and pnpm 11.

```sh
pnpm install
cp apps/caravan/.dev.vars.example apps/caravan/.dev.vars   # then set BETTER_AUTH_SECRET
pnpm --filter caravan db:migrate:local
pnpm dev                                                    # http://localhost:3100
```

Create an organization while `pnpm dev` runs:

```sh
cd apps/caravan
pnpm exec wrangler workflows trigger caravan-ops --local --port 3100 \
  '{"op":"seed","input":{"orgName":"Demo","slug":"demo","ownerEmail":"owner@demo.example","ownerName":"Owner","region":"enam"}}'
```

Then use "Forgot your password" with that address. Local mail stays on your machine:
`http://localhost:3100/api/dev/walk`.

The Worker also serves the map's style, tiles, fonts and sprites under `/api/map/*` from an optional R2 binding `MAPS`; until that binding exists the map falls back to OpenStreetMap.

## Check

```sh
pnpm run check                                  # typecheck and tests
pnpm --filter caravan run check:prod-build      # no dev route or secret names in the build
```

## Console

Staff sign in and land on the first page their roles may open: Dashboard, Deliveries, Drivers for owners, admins
and dispatchers (in that order); Members, Connected apps and Settings for owners and admins. A driver has no console
page. Each organization has a time zone (Settings, "Time zone"; UTC until one is chosen). It decides what "today"
is, which day the clean-up works from, and the times these pages show. Settings also holds the organization's start
point (a name and an address, with a map pin) where routes will begin; it is stored per organization for the route
planner.

- **Dashboard.** Cards, each only for people who may use what it shows:
  - Today (owner, admin, dispatcher): deliveries today, drivers on shift, and addresses being looked up.
  - Needs attention (same people): shown when a delivery today has an address that could not be found; it links to
    Deliveries with only those shown.
  - Connected apps (owner, admin): the five apps that sent most recently, each with when it last sent a delivery.
  - Getting started (owner, admin): choose delivery fields, add a driver, connect an app. It goes away when all three
    are done.
  - Recent activity (owner, admin): the last ten things that happened, grouped when one person or app did the same
    thing in a row, such as "Depot app received 12 deliveries". Lines name who and what, never a customer or a
    delivery.
- **Deliveries.** Pick a day (default today) to list that day's deliveries with their address, pin and where each came
  from (an app, by hand or by file). Owners, admins and dispatchers can:
  - Place the pin: set a map point for the address by hand. It applies to every delivery at that address, replaces
    a looked-up point and a point sent by an app, and is kept by the daily clean-up.
  - Look it up again: for an address that could not be found, start a fresh lookup.
  - Add delivery: type one in. It is saved as coming from "by hand", is checked against the organization's delivery
    fields like any other, and gets an id made by Caravan. It can hold a brand, a window and a load. An app cannot
    change or remove it.
  - Edit and Remove: change or remove a delivery that was added by hand or by file (not an app's). Caravan sets the
    revision for these changes. A removed delivery keeps its details until the daily clean-up clears them under the retention rule.
  - Import file: add many deliveries from a CSV file (up to 1 MB and 2,000 rows; the first row names the columns).
    You match the columns to the delivery fields and say how dates are written, check the result, then import.
    Rows that cannot be taken are listed by row and field, and nothing is saved from them. If the file has an
    order number, match it: importing the file again then updates those deliveries instead of adding them twice, and
    replaces what is stored, even a change made by hand, but only a row the file has changed: the same file again
    leaves a hand edit and a removal alone. Without one, a corrected row imported again is a new
    delivery. An import never changes a delivery that came from an app.
- **Plan.** Pick a day, choose drivers and plan it: a draft route for each driver, which dispatchers can change
  and then publish. It reaches the routing service through the optional `PLANNER_URL` variable (its
  address, for a local Docker engine) when set, else the `PLANNER` service binding; without either it
  the page says planning is not available. Once a day is published, Deliveries shows a Driver column for it. Caravan
  sends `POST ${PLANNER_URL}/plan` with a VROOM request body and, for drive times after an edit,
  `GET ${PLANNER_URL}/route/v1/driving/{lng,lat;...}?overview=false` as OSRM expects.
  The `PLANNER` binding (in `apps/caravan/wrangler.jsonc`; see `apps/planner/RUNBOOK.md`) points at the `caravan-planner` Worker (`apps/planner`), which has no public address and owns the routing engine's container; the image also runs locally under Docker, and `apps/planner/RUNBOOK.md` lists the steps to put it live.
- **Drivers.** Shifts and limits used when routes are planned. "Add driver" invites a person as a driver (owners and
  admins); until they accept they show as "Waiting to join" (visible to those who may invite).
  "Add drivers without a login" takes a list, one driver per line (name, then a short code and a note if you like),
  for drivers who have no sign-in yet; they show as "No login yet", and "Link to a person" in the row menu joins one
  to a signed-in driver later (owners, admins and dispatchers).
- **Connected apps** (the API keys page). Each key shows when it last sent a delivery and how many different
  deliveries it sent in the last 30 days.

## API

Send `Authorization: Bearer ck_...`. Create keys on the Connected apps page ("Connect an app"). A key is shown once.

| Call | Does |
| --- | --- |
| `GET /api/v1/me` | Answers `{ organizationId, name }` |
| `PUT /api/v1/deliveries` `{ deliveries }` | Creates or changes up to 500 deliveries |
| `POST /api/v1/deliveries/remove` `{ deliveries: [{ externalId, revision }] }` | Removes deliveries |
| `GET /api/v1/deliveries?date=YYYY-MM-DD` | That day's deliveries, each with its map point or why it has none |
| `GET /api/v1/routes?date=YYYY-MM-DD` | Answers `{ date, published, routes }`: for a published plan, each driver (`driverId`, `driver` as the code, else the name) with their stops in order (`externalId`, `position` from 0, `arrival` as `HH:MM`). `arrival` is minutes from midnight of `date`: a route that runs past midnight reads `24:00` or later (for example `25:10`). Stops still on a route after their delivery was removed or moved away keep their position, so positions can have gaps. A draft or no plan answers `published: false` and no routes. No customer names, addresses or phones; `driver` is the driver's code, else their account name |
| `GET /api/v1/schema` | Answers `{ version, schema }`: the JSON Schema (draft 2020-12) of a delivery for this organization |

Apps use `@caravan/sdk`, which also works over a service binding to the `CaravanRpc` entrypoint:

```ts
const caravan = createCaravanClient({ apiKey, binding: env.CARAVAN }); // or { apiKey, url }
const result = await caravan.putDeliveries([{ externalId, date, revision, address: { line }, fields: { gate: "B" } }]);
// also: removeDeliveries(removals), listDeliveries(date), listRoutes(date), getSchema()
```

- `externalId` is your id for the delivery. `revision` is your change number: raise it on every change.
- No call throws. Send a change again until the result is `ok`. Repeats and late arrivals change nothing.
- `ok` means Caravan answered. Read each item's `result`:
  - `saved` or `removed`: done.
  - `unchanged`: you sent this exact change before.
  - `stale`: Caravan holds this revision with different content, or a higher revision, and kept it. A removal is
    stale only when its revision is lower than the one held. Send the change again with a higher revision.
  - `invalid`: refused, with `error` naming the field (`fields.gate: required`, `fields.colour: not a field here`). One
    refused item never holds back the rest.
- `ignored` lists fields the organization has since turned off or retired that were still sent. The delivery was
  saved without them.
- Each delivery remembers where it came from. Everything sent with a key counts as one source (`api`, all keys
  together, so replacing a key changes nothing). A delivery that came from another source is refused, and revisions
  are compared only within one source.

## Delivery fields

Owners and admins choose what a delivery holds in Settings, under "Delivery fields".

- Always required, and not changeable: `externalId`, `revision`, `date` and `address.line`.
- `messages` (default `true`) is always honoured: a customer who opted out is never messaged. It cannot be removed.
- Fallbacks: without `name`, Caravan uses `orderRef`, then `externalId`. Without `serviceMinutes`, it uses the
  organization's default, which starts at 5.
- Free fields can each be required, optional or removed: `name`, `serviceMinutes`, `orderRef`, `phone`, `email`,
  `address.unit`, `address.city`, `address.region`, `address.postalCode`, `address.country`, `brand`, `window`,
  `load`, `notes`. A new organization starts with all of them optional.
- Own fields hold what the built-in ones do not: text, long text, number, date, yes or no, or one choice. Send them
  as `fields: { key: value }`. Up to 50 per organization, 50 choices each. A field can be labelled, required and
  shown to drivers.
- A key that is not a field of the organization is `invalid`.
- Nothing is deleted once saved. A field or a choice is retired instead, and values already stored stay. A field's
  key and type never change; its label can.
- Every save makes a new numbered version. A delivery records the version that checked it, and a newly required
  field applies to the next write, never to deliveries already stored.

`GET /api/v1/schema` describes the current version. A field that is off or retired is left out of that schema, so a
validator built from it refuses the field, while Caravan itself accepts the delivery, drops the field and lists it
as `ignored`.

## Keeping customer details

Each organization chooses how many days after the delivery date its customer details are kept: 30 to 730, default
90 (Settings, "Customer details"). A clean-up runs each day at 03:00 in the organization's time zone (UTC until one is chosen) and, for every delivery past that, clears
all its details (name, address, phone, email, notes, order number and own fields) and the map points looked up
for them. A delivery keeps its id, revision, date, source and whether it was removed. A delivery dated in the
future is never touched. An organization without a time zone keeps one extra day before clean-up. For an address where staff placed the pin, the address and the pin are kept, without a name or anything else, so nobody fixes the same address twice. Saving a shorter period tells the person
saving how many deliveries will lose their details.

## Audit log

Each organization's store keeps one line for every accepted change: when, who (API key, person or the system),
what (received, changed, removed, details deleted, fields changed, retention changed, address fixed, time zone changed, start point changed; no values are logged for those two), and the
delivery id and revision. It is kept for good: the retention period never touches it and nothing deletes it. It
never holds customer details, so deleting them stays real. The only readers are the dashboard's recent activity,
the connected apps' last-sent times and their 30-day delivery counts; all show names and counts, not delivery ids. No API reads it.

## Address lookup

A delivery sent without a `point` is looked up once per building with AWS and stays "pending" until then. It needs
an AWS user that may only geocode (its template is in the private deploy repository): create it in `us-east-1`, create one
access key for that user, then in `apps/caravan` run `pnpm exec wrangler secret put AWS_ACCESS_KEY_ID` and
`pnpm exec wrangler secret put AWS_SECRET_ACCESS_KEY`. Each organization is limited to 1000 lookups a day.

## First deploy

Each step creates something real. Do them in order.

1. `pnpm --filter caravan run provision --apply`, then paste the printed database id into `apps/caravan/wrangler.jsonc`
   and commit it. Copy the id into the private deploy repository too: live deploys read that copy.
2. In Relay, make an app for Caravan with a default transactional sender, and an API key for it.
3. Deploy from the private deploy repository. This also adds the custom domain `caravan.a6n.ai`.
4. In `apps/caravan`: `pnpm exec wrangler secret put BETTER_AUTH_SECRET` and `pnpm exec wrangler secret put RELAY_API_KEY`.
   Do this straight after step 3: every page answers with an error until `BETTER_AUTH_SECRET` is set.
5. In `apps/caravan`: run the seed command above without `--local --port 3100`. The owner gets no mail from the seed
   itself; they use "Forgot your password" to set one.

After the first deploy, each push to `main` is deployed by Cloudflare Workers Builds from the private deploy
repository. To pause, disable builds for the `caravan` Worker in the Cloudflare dashboard.

To go back to the previous version: `pnpm exec wrangler rollback` in `apps/caravan`. A database migration is not
undone by a rollback.
