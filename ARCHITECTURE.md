# Architecture

One Worker serves the screens and the API.

| Piece | Holds |
| --- | --- |
| D1 `caravan-db` (`SECURITY_DB`) | People, sessions, organizations, members, invites, API keys |
| Durable Object `OrgDO`, one per organization (`ORG`) | That organization's delivery data: driver profiles, stops and looked-up map points |
| Service binding `RELAY` | Invite and password mail, sent by Relay |
| Workflow `caravan-ops` (`OPS`) | Operator jobs: creating an organization |
| Rate limit `API_LIMIT` | Requests per API key |
| Entrypoint `CaravanRpc` | The stops API for apps on the same Cloudflare account |
| `packages/sdk` (`@caravan/sdk`) | The one definition of a stop, and the client apps use |
| AWS `geo-places` | Map point of an address, asked from the store's alarm |

Each organization's store is placed once, in the `region` given when the organization is created.
`caravan-db` is shared by all of them and lives in eastern North America.

## Layers

`shared` < `core` < `do` < `services` < `jobs`, in `apps/caravan/src`.

- `services/` applies the role rules and scopes every read and write to one organization.
- `console/ops.ts` and `console/session-ops.ts` are what the screens can do; each checks the caller.
- `console/*.fns.ts` expose those to the browser. Screens import only these, `components/` and `shared/`.

`apps/caravan/test/ui-boundary.test.ts` enforces the last rule.

## Rules that must stay true

- The organization id comes from the caller's session or API key, never from input.
- Sign-up is closed. Organizations come from the seed; people come from invites.
- Nobody grants access wider than their own.
- Nothing assumes a country, a postal code or a kind of goods.
- A removed stop keeps its row, so a late change cannot bring it back.
- A failed lookup stays "pending" and is tried again; only an address AWS cannot read is "not found".
