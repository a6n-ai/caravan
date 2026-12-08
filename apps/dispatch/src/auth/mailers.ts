import type { Env } from "../env";

export type SystemMailer = {
  invite(to: string, m: { url: string; orgName: string; role: string }): Promise<void>;
  reset(to: string, m: { url: string }): Promise<void>;
};

/** What the memory mailer would have sent; tests read it. */
export const memoryMail: { kind: "invite" | "reset"; to: string; url: string }[] = [];

const memory: SystemMailer = {
  invite: async (to, { url }) => void memoryMail.push({ kind: "invite", to, url }),
  reset: async (to, { url }) => void memoryMail.push({ kind: "reset", to, url }),
};

// Local development only. The link and the address are credentials-adjacent, so neither is printed.
const consoleMailer: SystemMailer = {
  invite: async () => console.info("invite mail written (link and address not printed)"),
  reset: async () => console.info("password mail written (link and address not printed)"),
};

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ESCAPES[c]);

async function sha256(s: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function relay(env: Env): SystemMailer {
  const send = async (to: string, kind: string, subject: string, line: string, action: string, url: string) => {
    await env.RELAY.send(env.RELAY_API_KEY, {
      stream: "transactional",
      to,
      // A line break would split the mail header.
      subject: subject.replace(/[\r\n]+/g, " "),
      html: `<p>${escapeHtml(line)}</p><p><a href="${escapeHtml(url)}">${action}</a></p>`,
      text: `${line}\n\n${action}: ${url}`,
      // Hashed: Relay keeps the key, and the url carries a sign-in secret.
      idempotencyKey: `${kind}:${await sha256(`${to} ${url}`)}`,
    });
  };
  return {
    invite: (to, { url, orgName, role }) =>
      send(to, "invite", `Join ${orgName} on Dispatch`, `You are invited to ${orgName} as ${role}.`, "Accept the invite", url),
    reset: (to, { url }) => send(to, "reset", "Set your Dispatch password", "Use this link within one hour to set your password.", "Set password", url),
  };
}

const MAILERS: Record<Env["MAILER"], (env: Env) => SystemMailer> = { memory: () => memory, console: () => consoleMailer, relay };

export function pickMailer(env: Env): SystemMailer {
  if (!env.MAILER || !Object.hasOwn(MAILERS, env.MAILER)) throw new Error("no mailer configured");
  return MAILERS[env.MAILER](env);
}
