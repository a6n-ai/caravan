export const MAX_OWNED_WORKSPACES = 5;

export const REGIONS = {
  wnam: "North America (west)",
  enam: "North America (east)",
  weur: "Europe (west)",
  eeur: "Europe (east)",
  apac: "Asia Pacific",
  oc: "Oceania",
  me: "Middle East",
} as const;

export type Region = keyof typeof REGIONS;

export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;
