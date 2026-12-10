import type { RosterRow } from "./console";

/** The Status cell: a person who has not accepted yet, a driver with no login, or a set-up driver. */
export const driverStatus = (driver: RosterRow | null): string =>
  !driver ? "Waiting to join" : driver.pending ? (driver.profile?.active ? "No login yet" : "Paused") : !driver.profile ? "Not set up" : driver.profile.active ? "Active" : "Paused";

/** Signed-in drivers a no-login entry can be linked to: the ones with no profile yet. */
export const linkChoices = (drivers: RosterRow[]): { userId: string; label: string }[] =>
  drivers.filter((d) => !d.pending && d.profile === null).map((d) => ({ userId: d.userId, label: d.name || d.email }));
