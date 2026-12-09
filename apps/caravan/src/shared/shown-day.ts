/** A real calendar day `YYYY-MM-DD` (the round trip refuses 2026-02-30). */
export const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;

// The router keeps a refused date in the search next to the checked one, so the search is checked again here.
// The fallback is the day the rows were loaded for, never a freshly worked-out today: that one moves at midnight, the rows do not.
export const shownDay = (searchDate: unknown, loadedDate: string): string => (isDate(searchDate) ? searchDate : loadedDate);
