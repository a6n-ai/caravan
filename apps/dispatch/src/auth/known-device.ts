// A browser that has proved who it is (signed in, or set the password from the mail) skips the per-email sign-in
// limit, so a stranger who fills that limit cannot lock its owner out. The per-network limit still applies to it.
export const KNOWN_COOKIE = "dispatch.known";

const YEAR_S = 365 * 24 * 60 * 60;

export async function emailMark(email: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(email.trim().toLowerCase())));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export const knownCookieOptions = (secure: boolean) => ({ httpOnly: true, secure, sameSite: "lax" as const, path: "/api/auth", maxAge: YEAR_S });
