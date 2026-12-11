#!/bin/bash
cd /vroom-express
osrm-routed --algorithm mld --ip 127.0.0.1 --port 5000 /data/region.osrm &
node src/index.js --port 3000 &
node /app/front.mjs &
trap 'kill 0' TERM INT
# One engine down means the container is useless: exit so the platform restarts it.
wait -n
exit 1
