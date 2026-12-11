#!/bin/bash
cd /vroom-express
# Engine and front output can repeat coordinates (OSRM's request log, VROOM's error text, a stack trace): drop every decimal number before it reaches the container log.
scrub() { sed -u -E 's/-?[0-9]+\.[0-9]+/#/g'; }
osrm-routed --algorithm mld --ip 127.0.0.1 --port 5000 -l WARNING --max-table-size 1000 --max-viaroute-size 1000 /data/region.osrm > >(scrub) 2>&1 &
node src/index.js --port 3000 > >(scrub) 2>&1 &
node /app/front.mjs > >(scrub) 2>&1 &
trap 'kill 0' TERM INT
# One engine down means the container is useless: exit so the platform restarts it.
wait -n
exit 1
