import { createBoundary } from "@foundry/commons/guard";
import { setResponseStatus } from "@tanstack/react-start/server";

// A known refusal keeps its words; anything else tells the browser nothing and logs only the error's name,
// because a message can carry an email address.
export const { run } = createBoundary({
  setStatus: setResponseStatus,
  internalMessage: "Something went wrong. Please try again.",
  onFailure: (_sent, status, cause) => {
    if (status >= 500) console.error("console call failed", cause instanceof Error ? cause.name : typeof cause);
  },
});
