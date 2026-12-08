# Caravan

Delivery planning for client organizations. One Cloudflare Worker (`apps/caravan`, TanStack Start).

Built so far: invite-only sign-in, roles (owner, admin, dispatcher, driver), members, driver profiles,
organization API keys, and an API and SDK for delivery stops with address lookup. The stops screen, route
planning, the driver's route page and proof of delivery are not built yet.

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
| `PUT /api/v1/stops` `{ stops }` | Creates or changes up to 500 stops |
| `POST /api/v1/stops/remove` `{ stops: [{ externalId, revision }] }` | Removes stops |
| `GET /api/v1/stops?date=YYYY-MM-DD` | That day's stops, each with its map point or why it has none |

Apps use `@caravan/sdk`, which also works over a service binding to the `CaravanRpc` entrypoint:

```ts
const caravan = createCaravanClient({ apiKey, binding: env.CARAVAN }); // or { apiKey, url }
const result = await caravan.putStops([{ externalId, date, revision, name, address: { line }, serviceMinutes: 3 }]);
```

- `externalId` is your id for the stop. `revision` is your change number: raise it on every change.
- No call throws. Send a change again until the result is `ok`. Repeats and late arrivals change nothing.
- Read each item's result. `invalid` names the field that was refused. `stale` means Caravan holds a change with
  that revision or a higher one and kept it: for a removal, the stop is still there. Send it with a higher revision.

## Address lookup

A stop sent without a `point` is looked up once per building with AWS and stays "pending" until then. It needs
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
