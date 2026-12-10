// MapLibre looks for its worker beside its own chunk, which the bundler never emits: the base map
// stays blank ("Worker failed to load"). Serve the copy in public/ instead; on a maplibre-gl upgrade
// re-copy dist/maplibre-gl-worker.mjs there (test/map-worker.test.ts fails until you do).
export const MAPLIBRE_WORKER = "/vendor/maplibre-gl-worker-6.21.0.mjs";

// Dynamic so maplibre stays out of the page bundle; registered before any map's own import resolves.
if (typeof window !== "undefined") void import("maplibre-gl").then((ml) => ml.setWorkerUrl(MAPLIBRE_WORKER));
