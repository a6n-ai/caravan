/** The map routes are read-only: every other method answers 405, and OPTIONS lists what is allowed. */
export const otherMethods = ({ request }: { request: Request }) =>
  request.method === "OPTIONS" ? new Response(null, { status: 204, headers: { allow: "GET, HEAD, OPTIONS" } }) : new Response(null, { status: 405, headers: { allow: "GET, HEAD, OPTIONS" } });
