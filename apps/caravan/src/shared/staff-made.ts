/** Sources that staff make, by hand or from a file: the console may edit and remove these, never an app's. */
export const STAFF_SOURCES = ["hand", "csv"] as const;

export const isStaffMade = (source: string): boolean => (STAFF_SOURCES as readonly string[]).includes(source);
