// Server calls already send safe words; a failed network request throws a TypeError whose text means nothing to a person.
export const errorText = (err: unknown): string =>
  err instanceof Error && !(err instanceof TypeError) ? err.message : "Something went wrong. Please try again.";
