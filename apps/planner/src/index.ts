import type { PlannerContainer } from "./planner-container.ts";

export { PlannerContainer } from "./planner-container.ts";

interface Env {
  PLANNER_CONTAINER: DurableObjectNamespace<PlannerContainer>;
  PLANNER_REGION?: string;
}

// One named instance per region: the region is the image's map data, so a second region is a second name and image.
export default {
  fetch: (request, env) => env.PLANNER_CONTAINER.getByName(env.PLANNER_REGION ?? "ontario").fetch(request),
} satisfies ExportedHandler<Env>;
