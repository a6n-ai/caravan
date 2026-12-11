# The planner engine: OSRM (routing) and VROOM (route planning) behind one port.
# Every stage is Debian trixie on the architecture being built, so the OSRM data is made by
# the same osrm binaries that serve it and nothing is copied across architectures or distros.
ARG OSRM_IMAGE=ghcr.io/project-osrm/osrm-backend:v26.11.0-debian@sha256:e1929ae2818226284d7ef007329098a30851c11528ab3712bc9c8d68da78278b

# Behind a TLS-intercepting proxy this download fails on the certificate: download the file on the
# host instead and pass its directory (holding source.osm.pbf) with --build-context osmsource=<dir>.
FROM debian:trixie-slim AS osmsource
RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates && rm -rf /var/lib/apt/lists/*
ARG OSM_URL=https://download.geofabrik.de/north-america/canada/ontario-latest.osm.pbf
RUN curl -fL --retry 3 -o /source.osm.pbf "$OSM_URL"

FROM debian:trixie-slim AS region
RUN apt-get update && apt-get install -y --no-install-recommends osmium-tool && rm -rf /var/lib/apt/lists/*
COPY --from=osmsource /source.osm.pbf /region/source.osm.pbf
WORKDIR /region
# west,south,east,north
ARG BBOX=-81.0,42.8,-78.0,44.6
RUN osmium extract --bbox "$BBOX" source.osm.pbf -o region.osm.pbf && rm source.osm.pbf

FROM debian:trixie-slim AS vroom
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates build-essential g++ libssl-dev libasio-dev libglpk-dev pkg-config && rm -rf /var/lib/apt/lists/*
ARG VROOM_RELEASE=v1.15.0
RUN git clone --branch "$VROOM_RELEASE" --depth 1 --recurse-submodules --shallow-submodules https://github.com/VROOM-Project/vroom.git \
 && make -C /vroom/src -j"$(nproc)"

# Its dependencies are plain JavaScript. Where the npm registry is unreachable from a build, run the
# same git clone and npm install on the host and pass the directory holding vroom-express/ with
# --build-context vroomexpress=<dir>.
FROM debian:trixie-slim AS vroomexpress
RUN apt-get update && apt-get install -y --no-install-recommends git ca-certificates nodejs npm && rm -rf /var/lib/apt/lists/*
ARG VROOM_EXPRESS_RELEASE=v0.12.0
RUN git clone --branch "$VROOM_EXPRESS_RELEASE" --depth 1 https://github.com/VROOM-Project/vroom-express.git /vroom-express \
 && cd /vroom-express && npm install --omit=dev --ignore-scripts --no-audit --no-fund

FROM ${OSRM_IMAGE} AS data
ARG OSRM_PROFILE=car
COPY --from=region /region/region.osm.pbf /data/region.osm.pbf
RUN osrm-extract -p /opt/${OSRM_PROFILE}.lua /data/region.osm.pbf \
 && osrm-partition /data/region.osrm \
 && osrm-customize /data/region.osrm \
 && rm /data/region.osm.pbf

FROM ${OSRM_IMAGE}
RUN apt-get update && apt-get install -y --no-install-recommends nodejs libssl3t64 libglpk40 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --no-create-home planner
COPY --from=vroom /vroom/bin/vroom /usr/local/bin/vroom
# vroom-express runs `<path>vroom`. VROOM's -l ends the solve (loading included) after that many seconds and answers with the best plan so far,
# so one slow plan cannot keep a quarter vCPU busy long after the front gave up on it.
RUN mkdir -p /app/bin && printf '#!/bin/sh\nexec /usr/local/bin/vroom -l 60 "$@"\n' > /app/bin/vroom && chmod 755 /app/bin/vroom
COPY --from=vroomexpress /vroom-express /vroom-express
COPY vroom-config.yml /vroom-express/config.yml
# osrm-routed opens its index files read-write, so the data belongs to the user that runs it.
COPY --from=data --chown=planner /data /data
COPY front.mjs entrypoint.sh /app/
# Nothing here needs root; the only other writable place is /tmp (vroom-express's request files and access log).
USER planner
ENV VROOM_LOG=/tmp
EXPOSE 8080
ENTRYPOINT ["/app/entrypoint.sh"]
