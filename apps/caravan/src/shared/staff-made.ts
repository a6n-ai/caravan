/** Sources that staff write by hand: the console may edit and remove these, never an app's. */
export const STAFF_SOURCES = ["hand"] as const;

export const isStaffMade = (source: string): boolean => (STAFF_SOURCES as readonly string[]).includes(source);
