import { lazy, Suspense, type ComponentProps } from "react";

const DeliveryMap = lazy(() => import("./delivery-map").then((m) => ({ default: m.DeliveryMap })));

// The box is the map's size, so the page does not jump when MapLibre arrives.
export function DeliveryMapLazy(props: ComponentProps<typeof DeliveryMap>) {
  return (
    <div className="h-96 w-full overflow-hidden rounded-lg border bg-muted">
      <Suspense fallback={<div role="status" aria-label="Loading the map" className="size-full animate-pulse" />}>
        <DeliveryMap {...props} />
      </Suspense>
    </div>
  );
}
