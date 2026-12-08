# Caravan

Delivery planning for client organizations. One Cloudflare Worker (`apps/caravan`, TanStack Start).

Built so far: invite-only sign-in, roles (owner, admin, dispatcher, driver), members, driver profiles and
organization API keys. Route planning, the driver's route page and proof of delivery are not built yet.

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

`GET /api/v1/me` with `Authorization: Bearer ck_...` answers `{ organizationId, name }`. Create keys on the
API keys page. A key is shown once.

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
