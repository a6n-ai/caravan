# Planner engine image

OSRM (road routing) and VROOM (route planning) in one image behind one port, 8080. The Worker in
`apps/planner` (a later task) starts it as a Cloudflare Container; locally it runs under `docker run`.

| Request | Goes to | Answer |
| --- | --- | --- |
| `POST /plan` (VROOM JSON) | vroom-express | VROOM JSON |
| `GET /route/v1/driving/{lng,lat;...}?overview=false` | osrm-routed | OSRM JSON |
| `GET /health` | both | `200 ok` once both answer, `503 not ready` before |
| anything else | | `404` |

A body over 5 MB gets `413`. `front.mjs` logs the method, the path without its query and the status,
never a body. The engine sees coordinates, shift and service times and windows only.

## Versions

| Part | Version | Source |
| --- | --- | --- |
| OSRM | v26.11.0 | official image `ghcr.io/project-osrm/osrm-backend:v26.11.0-debian` (multi-arch amd64 and arm64, Debian trixie), runtime base |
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
- Idle container memory after start: about 520 MiB (the OSRM data is memory mapped; a 1 GiB `basic` instance is tight but fits, measure under a 150-stop day in the next task).
- `linux/amd64` (what Cloudflare runs): `docker buildx build --platform linux/amd64` starts on this machine (the stages run under emulation) but the one attempt failed at the clip step with `ResourceExhausted: cannot allocate memory` in the 4 GiB VM, so no amd64 image was built or run here. The Dockerfile has no architecture-specific parts; build it on an amd64 host or a bigger VM before the first cloud push.

## Run and cold start

```sh
docker run --rm -d -p 8080:8080 --name caravan-planner caravan-planner:local
curl localhost:8080/health
```

Container start to `/health` 200: 0.75 s and 1.76 s in the two runs here (OSRM loads the data from the
warm page cache; expect longer on a cold disk or a small CPU share).

## Behaviour worth knowing

- **Distance.** vroom-express reports a route's `distance` only when VROOM is run with `-g`. Without it the field is absent (the first real answer had none; the adapter would have read 0). `vroom-config.yml` sets `geometry: true` server side, so callers send no `options`. The cost: every route carries an encoded `geometry` string and each step a `distance`. Real answer: 12,981 m for the three-job fixture.
- **Points off the map.** OSRM snaps any coordinate to the nearest road in its data, however far (`0,0` came back `Ok`, duration 0, snapped 9,400 km away to the edge of the clip). `front.mjs` closes that: `GET /route` gets `radiuses` of `SNAP_METRES` on every coordinate (OSRM answers `400 NoSegment`), and `POST /plan` checks each vehicle start and end and each job location with OSRM `/nearest` and answers `400 {"code":2,"error":"A location is outside the map"}` for the whole request when one is further than `SNAP_METRES` from a road. A request that already carries its own `radiuses` is left alone.
- vroom-express writes each request body to a temp file under `VROOM_LOG` (`/tmp`) and deletes it after the answer; its access log holds method, URL and status only.
- Process supervision: `entrypoint.sh` runs the three processes and exits non-zero when any dies, so the platform restarts the container.

## Fixtures

`fixtures/` holds answers recorded from this image, coordinates only (no names; OSM street names were
blanked in `route-answer.json`):

| File | What |
| --- | --- |
| `route-request.txt`, `route-answer.json` | two points in downtown Toronto, one leg, 376.9 s, 2,507.6 m |
| `plan-request.json`, `plan-answer.json` | one vehicle, three jobs (one with a window), `unassigned: []`, steps carry `id`, route `distance` 12,981 |
| `route-far-request.txt`, `route-far-answer.json` | `0,0` to `0.01,0.01`: HTTP 400 `NoSegment` |
| `plan-far-request.json`, `plan-far-answer.json` | a job at `0,0`: HTTP 400 `A location is outside the map` |

## Cloud runbook (owner approval needed; nothing here was run)

Pushing the image to Cloudflare's registry and deploying the container Worker happen in a later task and
only on the owner's yes. Build for `linux/amd64` first.
