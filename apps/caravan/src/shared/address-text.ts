/** An address as one line of text: the street line and the city, whichever are there. */
export const addressText = (a: { line: string; city?: string | null }) => [a.line, a.city].filter(Boolean).join(", ");

/** Whether a stored name is one the store made up (the id, the address, the order number) and not one a person typed. */
export const isFallbackName = (d: { name: string; externalId: string; orderRef?: string | null; address: { line: string; city?: string | null } }) =>
  d.name === d.externalId || d.name === addressText(d.address) || (!!d.orderRef && d.name === d.orderRef);
