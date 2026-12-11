import { expect, it } from "vitest";
import { MAPLIBRE_WORKER } from "../src/components/map/maplibre-worker";

const installed = import.meta.glob("../node_modules/maplibre-gl/{package.json,dist/maplibre-gl-worker.mjs}", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const served = import.meta.glob("../public/vendor/maplibre-gl-worker-*.mjs", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

it("serves the worker of the installed MapLibre version", () => {
  const { version } = JSON.parse(installed["../node_modules/maplibre-gl/package.json"]) as { version: string };
  expect(MAPLIBRE_WORKER).toBe(`/vendor/maplibre-gl-worker-${version}.mjs`);
  const file = served[`../public${MAPLIBRE_WORKER}`];
  expect(file).toBeDefined();
  expect(file === installed["../node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs"]).toBe(true);
});
