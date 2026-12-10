import { Component, lazy, Suspense, type ComponentProps, type ReactNode } from "react";
import { MAP_UNAVAILABLE } from "../../shared/pins";

const DeliveryMap = lazy(() => import("./delivery-map").then((m) => ({ default: m.DeliveryMap })));

// A chunk that fails to load would otherwise reach the route's error page and take the list down with it.
class MapBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    return this.state.failed ? <p className="p-4 text-sm text-muted-foreground">{MAP_UNAVAILABLE}</p> : this.props.children;
  }
}

// The box is the map's size, so the page does not jump when MapLibre arrives.
export function DeliveryMapLazy(props: ComponentProps<typeof DeliveryMap>) {
  return (
    <div className="h-96 w-full overflow-hidden rounded-lg border bg-muted">
      <MapBoundary>
        <Suspense fallback={<div role="status" aria-label="Loading the map" className="size-full animate-pulse" />}>
          <DeliveryMap {...props} />
        </Suspense>
      </MapBoundary>
    </div>
  );
}
