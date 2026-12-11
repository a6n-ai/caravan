import type { Map as MapLibreMap, Marker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { routeColour } from "../../shared/plan-view";
import { boundsOf, MAP_UNAVAILABLE, pinLabel, stopPinLabel, type Pin } from "../../shared/pins";
import { MAPLIBRE_WORKER } from "./maplibre-worker";

const STATE_CLASS: Record<Pin["state"], string> = { found: "bg-success", doubtful: "bg-warning", staff: "bg-info" };

export function DeliveryMap({ pins, selected, onSelect }: { pins: Pin[]; selected: string | null; onSelect: (externalId: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const markers = useRef(new Map<string, Marker>());
  const choose = useRef(onSelect);
  choose.current = onSelect;
  const [failed, setFailed] = useState(false);
  const [lib, setLib] = useState<{ ml: typeof import("maplibre-gl"); map: MapLibreMap } | null>(null);

  // A new array each render must not rebuild the markers: only a changed pin set (another day, a moved pin) does.
  const key = pins.map((p) => `${p.externalId}:${p.lat}:${p.lng}:${p.state}:${p.routeIndex}:${p.label}`).join("|");
  const current = useMemo(() => pins, [key]);
  // Placing or fixing a pin changes `key` but must not yank the view back to the whole day; only another set of deliveries refits.
  const fitKey = pins.map((p) => p.externalId).join("|");

  useEffect(() => {
    // Effects never run on the server; this lets the bundler leave MapLibre out of the Worker build.
    if (import.meta.env.SSR) return;
    let gone = false;
    let made: MapLibreMap | null = null;
    // Dynamic so the server render never loads MapLibre, which touches `window` on import.
    void import("maplibre-gl")
      .then((ml) => {
        if (gone || !box.current) return;
        ml.setWorkerUrl(MAPLIBRE_WORKER);
        made = new ml.Map({ container: box.current, style: "/api/map/style" });
        setLib({ ml, map: made });
      })
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
      made?.remove();
    };
  }, []);

  useEffect(() => {
    if (!lib) return;
    const { ml, map } = lib;
    for (const p of current) {
      const el = document.createElement("button");
      el.type = "button";
      const stop = p.routeIndex !== undefined && p.label !== undefined;
      el.setAttribute("aria-label", stop ? stopPinLabel(p.label!, p.route) : pinLabel(p.state));
      // A stop on the plan is a numbered disc in its route's colour; any other pin is a plain dot by state.
      el.className = stop
        ? `flex size-6 cursor-pointer items-center justify-center rounded-full border-2 border-background text-xs font-semibold shadow outline-none focus-visible:ring-2 focus-visible:ring-ring data-[selected=true]:z-10 data-[selected=true]:size-8 ${routeColour(p.routeIndex!)}`
        : `size-4 cursor-pointer rounded-full border-2 border-background shadow outline-none focus-visible:ring-2 focus-visible:ring-ring data-[selected=true]:z-10 data-[selected=true]:size-6 ${STATE_CLASS[p.state]}`;
      if (stop) el.textContent = p.label!;
      el.addEventListener("click", () => choose.current(p.externalId));
      markers.current.set(p.externalId, new ml.Marker({ element: el }).setLngLat([p.lng, p.lat]).addTo(map));
    }
    return () => {
      for (const m of markers.current.values()) m.remove();
      markers.current.clear();
    };
  }, [lib, current]);

  useEffect(() => {
    const bounds = lib && boundsOf(current);
    if (lib && bounds) lib.map.fitBounds(bounds, { padding: 48, maxZoom: 16, duration: 0 });
  }, [lib, fitKey]);

  useEffect(() => {
    for (const [id, m] of markers.current) {
      m.getElement().dataset.selected = String(id === selected);
      m.getElement().setAttribute("aria-pressed", String(id === selected));
    }
  }, [lib, current, selected]);

  // Thrown so the boundary around the map shows the message and the retry, the same as for a chunk that did not load.
  if (failed) throw new Error(MAP_UNAVAILABLE);
  return <div ref={box} className="size-full" />;
}
