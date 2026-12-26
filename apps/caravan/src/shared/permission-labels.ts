import { ORG_PERMISSIONS, type Resource } from "./permissions";

// Plain words for the Roles screen. The type makes a new permission fail the build until it has one.
const LABELS: { [R in Resource]: [string, Record<keyof (typeof ORG_PERMISSIONS)[R], string>] } = {
  organization: ["Workspace", { update: "Change details", delete: "Delete the workspace" }],
  member: ["Members", { create: "Add people", update: "Change roles", delete: "Remove people" }],
  invitation: ["Invites", { create: "Invite people", cancel: "Cancel invites" }],
  team: ["Teams", { create: "Create teams", update: "Edit teams", delete: "Delete teams" }],
  driver: ["Drivers", { read: "See drivers", write: "Change drivers" }],
  apikey: ["Connected apps", { manage: "Connect and disconnect apps" }],
  delivery: ["Deliveries", { read: "See deliveries", write: "Change deliveries" }],
  route: ["Routes", { read: "See routes", write: "Plan and publish routes" }],
  settings: ["Settings", { manage: "Change settings" }],
};

export const permissionGroups = () =>
  (Object.keys(LABELS) as Resource[]).map((resource) => {
    const [label, actions] = LABELS[resource];
    return { resource, label, actions: Object.entries(actions).map(([action, text]) => ({ permission: `${resource}:${action}`, label: text as string })) };
  });
