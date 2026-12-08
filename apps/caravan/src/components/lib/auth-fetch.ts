/** Better Auth's sign-in endpoints, the only auth routes the browser calls directly. */
export async function authPost(path: string, body: unknown): Promise<string | null> {
  const res = await fetch(`/api/auth${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (res.ok) return null;
  if (res.status === 429) return "Too many tries. Wait a few minutes and try again.";
  const sent = (await res.json().catch(() => null)) as { message?: string } | null;
  return sent?.message ?? "Something went wrong. Please try again.";
}

export async function signOut(): Promise<void> {
  await authPost("/sign-out", {});
  window.location.assign("/sign-in");
}
