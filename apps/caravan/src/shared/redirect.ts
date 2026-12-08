/** Only a path on this site. A second slash, a backslash or a control character can make a browser read another host. */
export function safeRedirect(raw: unknown): string {
  // eslint-disable-next-line no-control-regex
  return typeof raw === "string" && /^\/(?![/\\])[^\\\u0000-\u001f]*$/.test(raw) ? raw : "/";
}
