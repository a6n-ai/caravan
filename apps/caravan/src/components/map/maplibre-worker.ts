// MapLibre looks for its worker beside its own chunk, which the bundler never emits: the base map
// stays blank ("Worker failed to load"). Serve the copy in public/ instead; on a maplibre-gl upgrade
// re-copy dist/maplibre-gl-worker.mjs there (test/map-worker.test.ts fails until you do).
export const MAPLIBRE_WORKER = "/vendor/maplibre-gl-worker-6.21.0.mjs";
