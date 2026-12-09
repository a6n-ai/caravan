# Caravan

Delivery planning for client organizations. One Cloudflare Worker (`apps/caravan`, TanStack Start).

Built so far: invite-only sign-in, roles (owner, admin, dispatcher, driver), members, driver profiles,
organization API keys, an API and SDK for deliveries with address lookup, and Settings for what a delivery holds
and how long customer details are kept. The deliveries screen, route planning, the driver's route page and proof
of delivery are not built yet.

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

## Check

```sh
pnpm run check                                  # typecheck and tests
pnpm --filter caravan run check:prod-build      # no dev route or secret names in the build
```

## API

Send `Authorization: Bearer ck_...`. Create keys on the API keys page. A key is shown once.

| Call | Does |
| --- | --- |
| `GET /api/v1/me` | Answers `{ organizationId, name }` |
| `PUT /api/v1/deliveries` `{ deliveries }` | Creates or changes up to 500 deliveries |
| `POST /api/v1/deliveries/remove` `{ deliveries: [{ externalId, revision }] }` | Removes deliveries |
| `GET /api/v1/deliveries?date=YYYY-MM-DD` | That day's deliveries, each with its map point or why it has none |
| `GET /api/v1/schema` | Answers `{ version, schema }`: the JSON Schema (draft 2020-12) of a delivery for this organization |

Apps use `@caravan/sdk`, which also works over a service binding to the `CaravanRpc` entrypoint:

```ts
const caravan = createCaravanClient({ apiKey, binding: env.CARAVAN }); // or { apiKey, url }
const result = await caravan.putDeliveries([{ externalId, date, revision, address: { line }, fields: { gate: "B" } }]);
// also: removeDeliveries(removals), listDeliveries(date), getSchema()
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
90 (Settings, "Customer details"). A clean-up runs each day at 03:00 UTC and, for every delivery past that, clears
all its details (name, address, phone, email, notes, order number and own fields) and the map points looked up
for them. A delivery keeps its id, revision, date, source and whether it was removed. A delivery dated in the
future is never touched. A map point that staff fixed by hand is kept. Saving a shorter period tells the person
saving how many deliveries will lose their details.

## Audit log

Each organization's store keeps one line for every accepted change: when, who (API key, person or the system),
what (received, changed, removed, details deleted, fields changed, retention changed), and the delivery id and
revision. It is kept for good: the retention period never touches it and nothing deletes it. It never holds
customer details, so deleting them stays real. No screen or API reads it yet.

## Address lookup

A delivery sent without a `point` is looked up once per building with AWS and stays "pending" until then. It needs
an AWS user that may only geocode: deploy `deployment/aws/geo-iam.yaml` in `us-east-1`, create one access key
for that user, then in `apps/caravan` run `pnpm exec wrangler secret put AWS_ACCESS_KEY_ID` and
`pnpm exec wrangler secret put AWS_SECRET_ACCESS_KEY`. Each organization is limited to 1000 lookups a day.

## First deploy

Each step creates something real. Do them in order.

1. `pnpm --filter caravan run provision --apply`, then paste the printed database id into `apps/caravan/wrangler.jsonc`
   and commit it. Deploys from GitHub read the committed file.
2. In Relay, make an app for Caravan with a default transactional sender, and an API key for it.
3. `pnpm --filter caravan run deploy --apply`. This also adds the custom domain `caravan.a6n.ai`.
4. In `apps/caravan`: `pnpm exec wrangler secret put BETTER_AUTH_SECRET` and `pnpm exec wrangler secret put RELAY_API_KEY`.
   Do this straight after step 3: every page answers with an error until `BETTER_AUTH_SECRET` is set.
5. In `apps/caravan`: run the seed command above without `--local --port 3100`. The owner gets no mail from the seed
   itself; they use "Forgot your password" to set one.

For deploys from GitHub, add the repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, then set
the repository variable `CARAVAN_DEPLOY` to `1`. Set it to `0` to pause.

To go back to the previous version: `pnpm exec wrangler rollback` in `apps/caravan`. A database migration is not
undone by a rollback.
