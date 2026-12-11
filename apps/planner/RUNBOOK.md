# Planner Worker runbook (owner steps, nothing here has been run)

`caravan-planner` is a Worker with no route, no `workers.dev` address and no preview URLs. It owns one Container (the
OSRM + VROOM image of this folder) through the Durable Object `PlannerContainer`. Caravan reaches it only through its
service binding `PLANNER`. Every step below that changes something in Cloudflare is marked **needs your yes**.

Nothing was deployed, pushed or built to write this. What was checked offline: the unit tests of the Worker and the
Durable Object against fakes, the typecheck, `wrangler types` (reads and validates the whole config), and a
`wrangler deploy --dry-run --outdir` bundle of the code. What could not be checked offline: a real container start,
the `images.base` build, the `durable_object` policy being accepted at deploy, the real cold start. The first deploy
is the first time any of these run.

## Where this differs from the plan, and why (Cloudflare docs read 2026-12-11)

- The `@cloudflare/containers` package is deprecated; the code uses the Durable Object Container API (`ctx.container`).
- The `default` scheduling policy is deprecated and cannot be changed after the application exists, so this uses
  `durable_object` (public beta). Under it Wrangler rejects `image`, `instance_type` and `max_instances` in the
  `containers` entry. So: the image is `images.base` (built from `./Dockerfile`), the size is `instance: "standard-2"` in
  `start()` (1 vCPU, 6 GiB, 12 GB disk; the owner's decision of 2026-12-11, accepted by `ctx.container.start` per the Durable Object Container API page), and `max_instances: 2` has no equivalent. The
  stand-in is that the Worker always addresses one named instance (`ontario`, var `PLANNER_REGION`), so at most one
  container runs per region.
- The class is registered with the `exports` map (`type: "durable-object"`, `storage: "sqlite"`). There is no
  `migrations` block: the docs say never configure both.
- `wrangler deploy --dry-run` still builds the image (it only skips the push) and stops with an error without Docker.
  The dry-run here used a copy of the config without `containers`.
- Fallback if Cloudflare refuses the `durable_object` policy at deploy: use the plan's original shape (`image:
  "./Dockerfile"`, `instance_type: "standard-2"`, `max_instances: 2`, `scheduling_policy` omitted) and call
  `container.start({ enableInternet: false })` with no `image` or `instance`. That policy is deprecated and permanent
  once created, so prefer fixing the first shape.

## 1. Build and check the amd64 image (needs your yes: downloads about 1 GB, changes nothing in Cloudflare)

Cloudflare runs `linux/amd64`. This Mac is aarch64 and the emulated build ran out of memory, and `wrangler deploy`
builds for amd64 by default, so a deploy from this Mac would fail the same way. Use an amd64 Linux host (or a VM with
more than 4 GiB) with Docker. Follow the checklist "Before the first cloud push (linux/amd64)" in
[`README.md`](./README.md) (build, `ldd`/`vroom --help`, one `POST /plan`, memory, plan times with
`--cpus 1 --memory 4g`). Do not go on until it passes. The timings in the README are arm64 on 1 vCPU and 4 GiB (the Kiri VM cannot give the 6 GiB of `standard-2`); the first real check is on amd64 with the owner's day.

Cost: host time only. Undo: `docker rmi`.

Wrangler's own build cannot use the `--build-context` workaround of the README for a TLS-intercepting proxy, so the
host must reach Geofabrik and the npm registry directly (a normal server does).

## 2. Deploy `caravan-planner` (needs your yes: creates a Worker, a Durable Object class and a container application, pushes the image)

Needs the Workers Paid plan ($5 a month; Containers have no free tier) and `wrangler login` or an API token that may
edit Workers and Containers.

Route A, one command on the amd64 host (builds from `./Dockerfile` and pushes):

```sh
pnpm --filter caravan-planner exec wrangler deploy
```

Route B, when the image was already built in step 1 (so the deploy does not build it again):

```sh
pnpm --filter caravan-planner exec wrangler containers push caravan-planner:amd64
docker image inspect --format '{{join .RepoDigests "\n"}}' registry.cloudflare.com/<account id>/caravan-planner:amd64
```

then replace the `images.base` entry in `wrangler.jsonc` with `{ "image": "registry.cloudflare.com/<account id>/caravan-planner@sha256:<digest>" }`,
commit it, and run `wrangler deploy`. The `durable_object` policy only accepts a digest-pinned registry reference
there.

Wait several minutes after the first deploy: the docs say container requests can fail while Cloudflare provisions.
Then:

```sh
pnpm --filter caravan-planner exec wrangler containers list
pnpm --filter caravan-planner exec wrangler containers images list
```

Cost: the image is stored in Cloudflare's registry (about 0.5 GB of the 50 GB per account). A container is billed only
while it runs: for `standard-2` (1 vCPU, 6 GiB, 12 GB), memory $0.0000025 per GiB-second, disk $0.00000007 per GB-second, CPU $0.00002 per
vCPU-second of active use, with 25 GiB-hours, 375 vCPU-minutes and 200 GB-hours included each month on Workers Paid. A
planning session (a few seconds to start, 3 to 22 s of planning, 10 minutes idle before the container sleeps) holds 6 GiB for
about 10 minutes, so about 23 sessions a month fit in the included memory and each one after that is about 1 cent. At five plans a
day that is about $1.50 a month on top of the Workers Paid plan the account already has. A sleeping container costs nothing. Workers and Durable
Object requests are billed at their normal, tiny rates.

Undo: section "Delete everything" below.

## 3. Deploy Caravan (needs your yes: changes the live app)

Only after step 2. Caravan's `wrangler.jsonc` does not bind the planner yet, so merging this branch to `main` cannot break
Caravan's deploy. Once the `caravan-planner` Worker exists, add `{ "binding": "PLANNER", "service": "caravan-planner" }`
to `services` in `apps/caravan/wrangler.jsonc`, then merge and deploy Caravan (a binding to a Worker that does not exist
fails the deploy). Until then the Plan page says planning is not available. The GitHub deploy is paused while the
repository variable `CARAVAN_DEPLOY` is unset or `0`. Manual deploy: `pnpm --filter caravan run deploy --apply`. To go
back: `pnpm exec wrangler rollback` in `apps/caravan`.

A redeploy of the planner Worker does not replace a running container under the `durable_object` policy: the new image
applies after the 10-minute idle (or delete the instance).

## 4. Measure the cold start and set `COLD_START_MS` (needs your yes only for the plan it triggers)

There is no public address to curl, by design. Use the Plan page: leave the container idle for at least 12 minutes
(the Durable Object keeps it 10 minutes after the last request), then plan a small day and time it from the click to
the result; the container logs in the dashboard (Workers & Pages, Containers) show when it started. Expect a few seconds
to a healthy engine on `standard-2` (1 s or so on the arm64 test machine, 8 s on the old quarter-vCPU size) plus the
planning time (3 s for 150 stops and 22 s for 400 in the README measurements, arm64 on 1 vCPU and 4 GiB; the amd64 numbers
may differ). Set `COLD_START_MS` in `apps/caravan/src/core/planner.ts` (now 120 000) to the slowest cold run you saw
plus about 30 s, and redeploy Caravan. The Worker waits at most 45 s for `/health`; past that it answers 503
`{"error":"starting"}` without forwarding, which Caravan shows as "not available, try again". A cold start of 45 s
plus a long plan can pass the 120 s the adapter waits, with the same clean message and the stored plan untouched; a
retry once the container is warm succeeds. The plan cap is 400 stops (22 s measured on arm64, README "Plan times"); confirm it on amd64 with the owner's day below.

## 5. The owner's real day (needs your yes: the planning run)

Take Monday 2026-12-07: 152 stops, 4 drivers. OptimoRoute drove 1025 minutes; the earlier spike drove 849. Load the
day's deliveries into Caravan, plan with the same 4 drivers, and read the total drive minutes. The aim is no worse than
OptimoRoute; also check that no stop is left unassigned that OptimoRoute served and that the plan returns within the
adapter's wait. Write the figures in `apps/planner/README.md`.

## 6. CI, and how to pause

`.github/workflows/planner-deploy.yml` is a manual workflow (Actions tab, "Run workflow"; no push trigger, so merging it
runs nothing). It is the way to do steps 1 and 2 without this Mac, on a GitHub amd64 runner: it typechecks and tests the
package, builds the image, starts it and checks `/health` and one route answer, prints the container's memory, and only
then runs `wrangler deploy` (which builds the same image again and pushes it). It was not run yet. It needs the
repository secrets `CLOUDFLARE_API_TOKEN` (allowed to edit Workers and Containers: check the token's permissions before
the first run) and `CLOUDFLARE_ACCOUNT_ID`, which the Caravan deploy already uses. Running it is **your yes**: it
creates the Worker, the Durable Object class and the container application. Pause or undo as below.

A plain `wrangler deploy` rebuilds every layer each run (the extract download, the clip and the OSRM data take
about six minutes of build plus the 1 GB download). To keep the data layer, build with Buildx and a GitHub cache
(`docker/build-push-action` with `cache-from: type=gha`, `cache-to: type=gha,mode=max`, `load: true`, tag
`caravan-planner:ci`), push with `wrangler containers push caravan-planner:ci`, and deploy the digest-pinned reference
(Route B above). The cache only stays valid if the data stages do not change: `OSM_URL` points at `...-latest.osm.pbf`,
which changes daily, so pin a dated Geofabrik file in the build arguments when caching.

The workflow runs only when started by hand, so it needs no pause switch; to stop Caravan's own deploys set the
repository variable `CARAVAN_DEPLOY` to `0`. The container needs no pause of its own: it sleeps 10 minutes after the last request and then costs
nothing. To stop a running one at once, delete the application (below); the next `wrangler deploy` recreates it.

## Delete everything (needs your yes; this is the undo for steps 2 and 3)

Caravan must stop binding the Worker first: deploy a Caravan version without the `PLANNER` service binding (remove
that line from `apps/caravan/wrangler.jsonc`), otherwise Cloudflare refuses the delete because another Worker depends
on it (`--force` overrides that and leaves Caravan's planner broken).

```sh
pnpm --filter caravan-planner exec wrangler containers list                      # note the application ID
pnpm --filter caravan-planner exec wrangler containers delete <application id>   # stops and removes its instances
pnpm --filter caravan-planner exec wrangler delete --name caravan-planner        # --dry-run first to see what goes
pnpm --filter caravan-planner exec wrangler containers images list
pnpm --filter caravan-planner exec wrangler containers images delete caravan-planner:<tag>
```

Deleting an image breaks a rollback to a version that used it.
