/** One row of a file as the browser sends it: its number in the file and the delivery its columns made. */
export type ImportRowIn = { row: number; delivery: Record<string, unknown> };
/** Why a row cannot be taken, by its number in the file; never what was typed. */
export type Refusal = { row: number; error: string };
export type CheckAnswer = { refused: Refusal[] };
export type ImportAnswer = { saved: number; unchanged: number; refused: Refusal[]; ignored: string[] };

/** Longest order number that still leaves room for the prefix inside the 64 characters an id may have. */
export const MAX_ORDER_REF = 60;
