/** `arrival` is "HH:MM" from midnight of `date`; a route running past midnight reads 24:00 or later (e.g. "25:10"). A published day's routes, for an app that tells customers or crews what is coming. A draft is never shown. */
export type RouteView = {
  date: string;
  published: boolean;
  routes: { driverId: string; driver: string; stops: { externalId: string; position: number; arrival: string }[] }[];
};
