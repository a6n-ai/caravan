import { Button } from "@foundry/ui/button";
import { Component, lazy, Suspense, useState, type ComponentProps, type ReactNode } from "react";
import { MAP_UNAVAILABLE } from "../../shared/pins";

const load = () => lazy(() => import("./delivery-map").then((m) => ({ default: m.DeliveryMap })));
// React.lazy remembers a failed import for good, so a retry needs a new one.
let DeliveryMap = load();

// A map that fails (a chunk that did not load, no WebGL) would otherwise reach the route's error page and take the list down with it.
class MapBoundary extends Component<{ children: ReactNode; onRetry: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="flex flex-col items-start gap-3 p-4">
        <p className="text-sm text-muted-foreground">{MAP_UNAVAILABLE}</p>
        <Button variant="outline" onClick={this.props.onRetry}>
          Try again
        </Button>
      </div>
    );
  }
}

// The box is the map's size, so the page does not jump when MapLibre arrives.
export function DeliveryMapLazy(props: ComponentProps<typeof DeliveryMap>) {
  const [attempt, setAttempt] = useState(0);
  const retry = () => {
    DeliveryMap = load();
    setAttempt((n) => n + 1);
  };
  return (
    <div className="h-96 w-full overflow-hidden rounded-lg border bg-muted">
      <MapBoundary key={attempt} onRetry={retry}>
        <Suspense fallback={<div role="status" aria-label="Loading the map" className="size-full animate-pulse" />}>
          <DeliveryMap {...props} />
        </Suspense>
      </MapBoundary>
    </div>
  );
}
