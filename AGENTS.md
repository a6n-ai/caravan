# Dispatch: agent guide

Delivery planning for client organizations: drivers, routes, proof of delivery.
One Cloudflare Worker (`apps/dispatch`, TanStack Start).

## Commands

```sh
pnpm dev
pnpm typecheck
pnpm test
pnpm --filter dispatch build
```

## Conventions

- Match the repo's language and patterns. Comment only the non-obvious why.
- Read a file before editing it. Search all callers before changing a function.
- Layers: `shared` < `core` < `do` < `services` < `jobs`. UI imports only `shared/`, `components/` and `console/*.fns.ts`; `test/ui-boundary.test.ts` enforces it.
- Nothing assumes a country, a postal code or a kind of goods.
- Screen text stays non-technical.
- Never commit secrets. Specs, plans and notes go in `.agents/docs/` (gitignored).
- Run one heavy Node command at a time with `NODE_OPTIONS=--max-old-space-size=4096`.
