// The local-only mail route. It is left out of the production route tree and checked absent from the bundle.
export const DEV_ROUTE = "/api/dev/walk";
// The router matches ignore patterns against the file name only, so the route's last segment must be unique among route files.
export const DEV_ROUTE_FILE_PATTERN = `^${DEV_ROUTE.split("/").pop()}\\.ts$`;
