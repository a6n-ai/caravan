# Planner engine image

OSRM (road routing) and VROOM (route planning) in one image behind one port, 8080. The Worker in
`apps/planner` (a later task) starts it as a Cloudflare Container; locally it runs under `docker run`.

| Request | Goes to | Answer |
| --- | --- | --- |
| `POST /plan` (VROOM JSON) | vroom-express | VROOM JSON |
| `GET /route/v1/driving/{lng,lat;...}?overview=false` | osrm-routed | OSRM JSON |
| `GET /health` | both | `200 ok` once both answer, `503 not ready` before |
| anything else | | `404` |

A body over 5 MB gets `413`. `front.mjs` logs the method, the status and the path with the part after
`/route/v1/driving/` replaced by `-` (an unknown path is logged as `(other)`), never a body or a query.
The engine sees coordinates, shift and service times and windows only.

## Versions

| Part | Version | Source |
| --- | --- | --- |
| OSRM | v26.11.0 | official image `ghcr.io/project-osrm/osrm-backend:v26.11.0-debian`, pinned in the Dockerfile by its multi-arch index digest `sha256:e1929ae2...` (amd64 and arm64, Debian trixie), runtime base |
| VROOM | v1.15.0 | built from source in a trixie stage (job steps use `id`) |
| vroom-express | v0.12.0 | cloned, `npm install --omit=dev` |
| osmium-tool | Debian trixie package | clips the extract |

The official VROOM image (`vroom-project/vroom-docker`) is also multi-arch, but it is Debian bookworm
and OSRM is trixie, so copying VROOM's binary into the OSRM image would cross distros. VROOM is built
in a trixie stage of the same image instead. Every stage is the architecture being built, and the OSRM
data is made inside the build by the same `osrm-extract`, `osrm-partition` and `osrm-customize` that
`osrm-routed` runs, so nothing is copied between architectures or distros.

## Build arguments

| Argument | Default | Meaning |
| --- | --- | --- |
| `OSM_URL` | `https://download.geofabrik.de/north-america/canada/ontario-latest.osm.pbf` | extract to download (about 1 GB) |
| `BBOX` | `-81.0,42.8,-78.0,44.6` | west,south,east,north: southern Ontario, the Greater Toronto Area plus Hamilton, Niagara, Kitchener-Waterloo, Barrie and Peterborough (the map work in `apps/caravan/src/map/` has no fixed region, it serves any tile) |
| `OSRM_PROFILE` | `car` | `/opt/<profile>.lua` of the OSRM image |
| `OSRM_IMAGE` | the ghcr tag above | base for the data and runtime stages |
| `VROOM_RELEASE`, `VROOM_EXPRESS_RELEASE` | `v1.15.0`, `v0.12.0` | git tags |

The region is the image's data; nothing in the code assumes a country. Runtime knob: `SNAP_METRES`
(default 1000), see below.

## Build

```sh
docker build -t caravan-planner:local apps/planner
```

Behind a TLS-intercepting proxy (Zscaler) the downloads inside a build can fail on the certificate
(`curl: (60) SSL certificate problem`, npm hanging). Do not turn verification off. Download on the host
and hand the files in as named build contexts, which replace the downloading stages:

```sh
mkdir -p /tmp/osm /tmp/vex
curl -fL -o /tmp/osm/source.osm.pbf https://download.geofabrik.de/north-america/canada/ontario-latest.osm.pbf
git clone --branch v0.12.0 --depth 1 https://github.com/VROOM-Project/vroom-express.git /tmp/vex/vroom-express
(cd /tmp/vex/vroom-express && npm install --omit=dev --ignore-scripts --no-audit --no-fund)
docker build -t caravan-planner:local \
  --build-context osmsource=/tmp/osm --build-context vroomexpress=/tmp/vex apps/planner
```

Apt (plain http) and `git clone` from GitHub worked inside builds on this machine; Geofabrik over https
and the npm registry did not. This is what the proof below used. On this Kiri setup the builder cannot
pull from ghcr.io either (`failed to resolve source metadata ... not found`) although `docker pull` on
the host can: pull the OSRM image, tag it locally (`docker tag ghcr.io/project-osrm/osrm-backend:v26.11.0-debian osrm-local:v26.11.0`) and
add `--build-arg OSRM_IMAGE=osrm-local:v26.11.0`.

The pbf and the built data never go into git; the `.dockerignore` keeps the build context to four files.
`vroom-express` ships no lockfile, so its dependency tree is whatever `npm install` resolves that day.

The Docker VM here has 4 GiB. `osmium extract` on the 1 GB Ontario file is the memory peak of the
build: it was killed (`cannot allocate memory`) once when run beside other work in the VM, so build with
nothing else running, or give the VM more memory.

### Measured here (aarch64, Kiri, 2 CPUs, 4 GiB)

- Cold build with the host-downloaded pbf: about 6 minutes (VROOM compile 3.5 min in parallel with the clip, 51 s, and the OSRM data, 106 s); a rebuild after editing `front.mjs` or the config: 25 s. The host download of the 972 MB extract took about 7 minutes.
- Extract after the clip: 28.5 million nodes, 3.8 million ways. Baked OSRM data (MLD): 709 MB in `/data`.
- Image: 498 MB as Docker reports it (`docker image inspect`: 497,513,609 bytes), `linux/arm64`.
- Container memory (`docker stats`, `--memory 1g`, earlier image): about 520 MiB idle, 658 MiB peak while planning 150 stops, 692 MiB while a 400-stop request ran. The 709 MB of OSRM data is read from disk into the page cache and `osrm-routed` maps it, so most of the idle figure is data pages that the container's limit counts while they are resident. At `--memory 4g` the 400-stop peak is about 600 MiB (see Plan times), against 6 GiB on `standard-2`.
- `linux/amd64` (what Cloudflare runs): `docker buildx build --platform linux/amd64` starts on this machine (the stages run under emulation) but the one attempt failed at the clip step with `ResourceExhausted: cannot allocate memory` in the 4 GiB VM, so no amd64 image was built or run here. The Dockerfile has no architecture-specific parts; build it on an amd64 host or a bigger VM before the first cloud push.

## Run and cold start

```sh
docker run --rm -d -p 8080:8080 --name caravan-planner caravan-planner:local
curl localhost:8080/health
```

Container start to `/health` 200: 0.75 s and 1.76 s in the two runs here (OSRM loads the data from the
warm page cache; expect longer on a cold disk or a small CPU share).

## Live check

```sh
docker run --rm -d -p 8080:8080 --name caravan-planner caravan-planner:local
(cd apps/caravan && PLANNER_URL=http://localhost:8080 npx vitest run test/planner-live.test.ts --maxWorkers=2)
docker stop caravan-planner
```

The test plans `scripts/synthetic-day.ts` (150 stops: 8.3 s on the 2 CPU VM without a CPU limit), an even split, five drive times, a far stop (unassigned while the other 19 are planned) and a far starting point (rejected). Without `PLANNER_URL` it skips itself; `apps/caravan/test/planner.test.ts` runs the recorded `fixtures/` answers through the adapter with no engine.

## Plan times

Production size: Cloudflare instance type `standard-2` (1 vCPU, 6 GiB memory, 12 GB disk; the owner's decision, set in `src/planner-container.ts`). These are **arm64 numbers on 1 vCPU and 4 GiB**: the Kiri Docker VM has 4 GiB, so 6 GiB cannot be tested here and `--memory 4g` is a conservative stand-in. The first real check is on amd64 with the owner's day (`RUNBOOK.md`, step 5).

The synthetic day of `apps/caravan/scripts/synthetic-day.ts` (stops over the Greater Toronto Area, 5 minute services, ten with a window, shifts 09:00 to 17:00, `maxStops` 60; drivers: 4 for up to 240 stops, else stops/60 rounded up), `POST /plan` through the front, image `linux/arm64`, `docker run --cpus 1 --memory 4g`, a fresh container per row (except the back-to-back one), VROOM `-l 60` through the `/app/bin/vroom` wrapper (the solve, loading included, stops after 60 s and VROOM answers with the best plan so far):

| Stops (drivers) | `explore` | Plan time | Loading + solving | Unassigned | Route cost | Peak memory (anon / incl. page cache) |
| --- | --- | --- | --- | --- | --- | --- |
| 150 (4) | 2 | **2.8 s** | 0.6 + 2.2 s | 0 | 43,661 | 528 / 533 MiB |
| 250 (5) | 2 | **9.8 s** | 2.3 + 7.1 s | 0 | 60,002 | 561 / 567 MiB |
| 400 (7) | 2 | **22.2 s** | 4.3 + 17.7 s | 8 | 82,268 | 590 / 596 MiB |
| 400 then 150, same container | 2 | **20.2 s**, then **2.4 s** | 2.4 + 17.7 s, then 0.6 + 1.8 s | 8, then 0 | 82,268, 43,661 | 595 / 600 MiB |
| 150 (4) | 5 | **6.1 s** | 0.6 + 5.4 s | 0 | 43,246 | 528 / 974 MiB |
| 400 (7) | 5 | **55.4 s** | 2.7 + 52.4 s | 8 | 82,435 | 589 / 631 MiB |

The 8 unassigned at 400 stops are the same at both settings and well under the 60 s limit, so they are what the day's shifts and the 60-stop driver cap leave out, not the limit cutting the plan. "Incl. page cache" is the cgroup's `memory.current` (the mapped OSRM data counts there; the 974 MiB is one sampled spike). Container start to `/health` 200: 0.6 to 1.6 s here.

**Chosen: `explore` 2, `-l` 60, `MAX_PLAN_STOPS` 400.** The rule was the highest `explore` of {5, 2} where 400 stops plan in at most 45 s and 150 in at most 20 s: 5 plans 150 stops in 6.1 s but 400 in 55.4 s (over 45 s and close to the 60 s limit), so 2 stays. At 2, 400 stops take 22 s (20 to 22 s over three runs), under the 45 s bar, so the cap is 400. Route cost at 2 against 5: +1.0 % at 150 stops, -0.2 % at 400. 400 stops plus a cold start sits well inside the 120 s the adapter allows through the service binding (`COLD_START_MS`) and the 60 s of a direct `PLANNER_URL`.

**One slow plan cannot starve the next.** On the old quarter-vCPU size a 400-stop plan ran past the front's 120 s limit and a plan sent right after it also failed; `-l 60` ended that. On 1 vCPU the 400-stop plan ends at 20 s and the 150-stop plan sent right after it in the same container took 2.4 s (table above), so the limit is now a backstop and not something a normal day reaches. If a bigger day is ever allowed, measure it again before raising the cap, and set `threads` in `vroom-config.yml` only after a size with more than one vCPU.

### History: the `basic` instance (1/4 vCPU, 1 GiB), superseded

The first sizing measured `docker run --cpus 0.25 --memory 1g` on the same 2 CPU VM. Kept for the record; `basic` is no longer used.

| `explore` | 150 stops | route cost vs 5 | 400 stops (before the 60 s limit) |
| --- | --- | --- | --- |
| 5 (VROOM's default) | 64 s | 43,246 | 502 after 122 s |
| 2 | 25.6 to 26.6 s | +1.0 % | 502 after 121 s |
| 0 | 11.7 s | +2.2 % | 54 s (200, 8 of 400 unassigned) |

With the limit at `explore` 2: 150 stops 26.3 s, 200 stops 55.9 s, 250 stops 57.0 s, 400 stops 60.2 s (16 unassigned, cut by the limit); cold start 7 to 8 s; memory peaked at 658 MiB (150 stops) and 700 MiB (400 stops) in a 1 GiB limit. `MAX_PLAN_STOPS` was 200 for that size.

## Behaviour worth knowing

- **Distance.** vroom-express reports a route's `distance` only when VROOM is run with `-g`. Without it the field is absent (the first real answer had none; the adapter would have read 0). `vroom-config.yml` sets `geometry: true` server side, so callers send no `options`. The cost: every route carries an encoded `geometry` string and each step a `distance`. Real answer: 12,981 m for the three-job fixture.
- **Table and route size.** `osrm-routed` runs with `--max-table-size 1000 --max-viaroute-size 1000` (its default is 100, so any day over about 98 locations failed with 500 `Too many table coordinates`). vroom-express allows 1000 locations and 50 vehicles (`maxlocations` and `maxvehicles` in `vroom-config.yml`, enforced again by the front before any probe); the adapter caps a plan at `MAX_PLAN_STOPS` (400) stops. 150 and 400-stop days are in the live test.
- **Points off the map.** OSRM snaps any coordinate to the nearest road in its data, however far (`0,0` came back `Ok`, duration 0, snapped 9,400 km away to the edge of the clip). `front.mjs` closes that, with `SNAP_METRES` (default 1000) as the limit:
  - `GET /route`: every coordinate gets a `radiuses` bound (a caller's own `radiuses` is dropped), so a far point answers `400 NoSegment`. The path is decoded first and a `.json` suffix removed before the check, and only a plain `lng,lat;lng,lat` list is forwarded (anything else is `400 bad route request`), so what was checked is what OSRM receives.
  - `POST /plan`: each job location is checked with OSRM `/nearest`. A job outside the map is taken out of the request and listed in the answer's `unassigned` as `{ "id": n }`; the other jobs keep their ids (they need not be contiguous), and `summary.unassigned` is updated. When no job is left the answer is `code 0`, `routes: []`, every job unassigned (VROOM itself refuses a request with no task, `400 No task defined.`). A vehicle start or end outside the map, or a shipment outside the map, refuses the whole request: `400 {"code":2,"error":"A location is outside the map"}`. The recorded answers are in `fixtures/`.
  - Input and work caps (`front.mjs`): `vehicles`, `shipments` and `jobs` must each be an array of objects (absent counts as empty), else `400 Invalid request`; more than 1000 locations (vehicle starts and ends, job locations, shipment pickups and deliveries) or more than 50 vehicles is `400 Too many locations`, answered before the first probe. The `/nearest` probes run at most 16 at a time across all requests and each gets 2 s: a probe that times out or gets no answer counts as on the road, so a slow OSRM never drops a stop (if OSRM is really down, VROOM's own call to it fails the request). Any exception in the handler answers `500 {"error":"internal"}`; an unhandled rejection or uncaught exception logs only the error's name and exits 1, so the platform restarts the container. Checked by `node --test apps/planner/front.test.mjs` (fake OSRM and VROOM, no Docker).
  - VROOM itself snaps with a 35 km radius when it asks OSRM, so the check above is what keeps a stop between 1 and 35 km from a road out of a plan.
- **Logging and privacy.** Nothing logs a coordinate. `osrm-routed` runs with `-l WARNING` (its INFO level logs every request path with its coordinates). `entrypoint.sh` also passes the output of `osrm-routed` and vroom-express through a filter that replaces every decimal number with `#`, in case an error text repeats a point. `front.mjs` logs `GET /route/v1/driving/- 200` (the version and profile only when each matches `^[\w.]+$`, else `GET /route/- 400`; control characters are stripped), and its own stdout and stderr go through the same filter in `entrypoint.sh`. Checked with `docker logs` after route, plan, far-pin and bad-body requests: only method, path and status. **Known exposure:** vroom-express writes each request body (coordinates, service times, windows) to a temp file under `/tmp` while VROOM runs and unlinks it when the answer is sent; a crash can leave one behind. The container is private (no public address) and its filesystem is gone with the instance, so this is accepted; vroom-express offers no way to pass the body to VROOM without the file.
- **User and files.** The container runs as `planner` (uid 10001), not root. `/tmp` stays writable (vroom-express's request files and access log); the baked data in `/data` belongs to `planner` because `osrm-routed` fails to start (`File ... mapping failed: Permission denied`) when it cannot open it for writing.
- **VROOM settings.** `-l 60` (solve time limit, through the `/app/bin/vroom` wrapper), `threads: 1` (the search is single-threaded and `standard-2` has one vCPU) and `override: false` (a caller's `options` is ignored; the adapter sends none). `explore` is 2 (VROOM's default is 5), see Plan times above.
- vroom-express writes each request body to a temp file under `VROOM_LOG` (`/tmp`); its access log holds method, URL and status only.
- Process supervision: `entrypoint.sh` runs the three processes and exits non-zero when any dies, so the platform restarts the container.

## Fixtures

`fixtures/` holds answers recorded from this image, coordinates only (no names; OSM street names were
blanked in `route-answer.json`):

| File | What |
| --- | --- |
| `route-request.txt`, `route-answer.json` | two points in downtown Toronto, one leg, 376.9 s, 2,507.6 m |
| `plan-request.json`, `plan-answer.json` | one vehicle, three jobs (one with a window), `unassigned: []`, steps carry `id`, route `distance` 12,981 |
| `route-far-request.txt`, `route-far-answer.json` | `0,0` to `0.01,0.01`: HTTP 400 `NoSegment` |
| `plan-far-request.json`, `plan-far-answer.json` | the same three jobs with job 1 at `0,0`: HTTP 200, jobs 0 and 2 routed, `unassigned: [{ "id": 1 }]` |
| `plan-far-vehicle-request.json`, `plan-far-vehicle-answer.json` | the vehicle starts at `0,0`: HTTP 400 `A location is outside the map` |
| `plan-all-far-request.json`, `plan-all-far-answer.json` | every job at `0,0`: HTTP 200, `routes: []`, all three unassigned |

## Before the first cloud push (linux/amd64)

Cloudflare runs `linux/amd64`; every check above was on `linux/arm64`. Do these, on an amd64 host or a VM with more than 4 GiB (the emulated build ran out of memory at the `osmium` step in the 4 GiB Kiri VM):

- [ ] Build the image on amd64 (`docker build --platform linux/amd64 ...`, with the host-downloaded contexts if a proxy intercepts TLS).
- [ ] VROOM's build flags: `src/makefile` of v1.15.0 uses `-O3 -std=c++20 -DNDEBUG ...` and no `-march=native` (read in this round), and the Dockerfile passes no `CXXFLAGS`, so the binary is a generic target for the machine type. If a later VROOM release or an added flag brings in `-march=native`, replace it with a generic target (`-march=x86-64-v2`) so the binary runs on any amd64 instance.
- [ ] `libssl3t64` and `libglpk40` install on trixie amd64 (the `apt-get install` step of the runtime stage succeeds and `ldd /usr/local/bin/vroom` shows no `not found`).
- [ ] `docker run --rm caravan-planner:amd64 vroom --help` exits 0, and one `POST /plan` (`fixtures/plan-request.json`) answers `plan-answer.json`'s routes.
- [ ] Measure memory (`docker stats`) idle and during a 400-stop plan with `--memory 4g`; compare with the arm64 figures above (about 600 MiB peak).
- [ ] Plan times with `docker run --cpus 1 --memory 4g` (or on a real `standard-2`) for the 150, 250 and 400-stop days; compare with the arm64 figures above (2.8, 9.8 and 22.2 s) and confirm `MAX_PLAN_STOPS` 400 and `explore` 2 (amd64 may be faster or slower). The first real check is the owner's day on amd64.
- [ ] The OSRM base image is already pinned by digest in the `Dockerfile` (`OSRM_IMAGE`). To move to a newer release, look the digest up with `docker buildx imagetools inspect ghcr.io/project-osrm/osrm-backend:<tag>` (the `Digest:` line is the multi-arch index) and put `<tag>@sha256:<digest>` in the `ARG`.

## Cloud runbook (owner approval needed; nothing here was run)

Pushing the image to Cloudflare's registry and deploying the container Worker happen in a later task and
only on the owner's yes. Build for `linux/amd64` first.
