import handler from "@tanstack/react-start/server-entry";

export { OrgDO } from "./do/org-do";
export { OpsWorkflow } from "./jobs/ops-workflow";
export { CaravanRpc } from "./rpc/caravan-rpc";

const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy": "frame-ancestors 'self'",
  "x-frame-options": "SAMEORIGIN",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
};

async function fetch(...args: Parameters<typeof handler.fetch>): Promise<Response> {
  const res = await handler.fetch(...args);
  // A 101 upgrade cannot be rebuilt, and asset and fetch responses have immutable headers.
  if (res.status === 101) return res;
  const out = new Response(res.body, res);
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) if (!out.headers.has(name)) out.headers.set(name, value);
  return out;
}

export default { fetch };
