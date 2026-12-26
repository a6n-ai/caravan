import { Badge } from "@foundry/ui/admin/badge";
import { FormError } from "@foundry/ui/admin/form-error";
import { PageLoading } from "@foundry/navigation/page-loading";
import { LocalTime } from "@foundry/ui/admin/local-time";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { runAction } from "@foundry/ui/admin/run-action";
import { SettingsCard } from "@foundry/ui/admin/settings-card";
import { Button } from "@foundry/ui/button";
import { Input } from "@foundry/ui/input";
import { Label } from "@foundry/ui/label";
import { toast } from "@foundry/ui/toast";
import { createFileRoute, useRouter } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { errorText } from "../../components/lib/error-text";
import { changePasswordFn, getAccount, renameSelfFn, signOutDeviceFn } from "../../console/account.fns";

// Also shown while the page loads.
const Header = () => <PageHeader crumbs={[{ label: "Account" }]} />;

export const Route = createFileRoute("/_app/account")({
  loader: () => getAccount(),
  pendingComponent: () => (
    <>
      <Header />
      <PageLoading layout="form" className="px-4 pb-4" />
    </>
  ),
  component: AccountPage,
});

// Edge and Opera name Chrome too, so they are matched first. Android names Linux, iPhone names Mac.
const BROWSERS = [["Edg/", "Edge"], ["OPR/", "Opera"], ["Firefox/", "Firefox"], ["Chrome/", "Chrome"], ["Safari/", "Safari"]] as const;
const SYSTEMS = [["iPhone", "iPhone"], ["iPad", "iPad"], ["Android", "Android"], ["Windows", "Windows"], ["Mac OS", "Mac"], ["Linux", "Linux"]] as const;

function deviceName(agent: string): string {
  const browser = BROWSERS.find(([mark]) => agent.includes(mark))?.[1] ?? "Unknown browser";
  const system = SYSTEMS.find(([mark]) => agent.includes(mark))?.[1];
  return system ? `${browser} on ${system}` : browser;
}

function useSubmit(action: () => Promise<unknown>, done: string, after: () => void | Promise<void>) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setPending(true);
    try {
      await action();
      toast.success(done);
      await after();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }
  return { error, pending, submit };
}

function AccountPage() {
  const account = Route.useLoaderData();
  const router = useRouter();
  const reload = () => router.invalidate();
  const [name, setName] = useState(account.name);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const rename = useSubmit(() => renameSelfFn({ data: { name } }), "Name saved", reload);
  const password = useSubmit(
    () => changePasswordFn({ data: { current, next } }),
    "Password changed. Your other devices are signed out.",
    async () => {
      setCurrent("");
      setNext("");
      await reload();
    },
  );
  return (
    <>
      <Header />
      <div className="grid gap-6 px-4 pb-8">
        <SettingsCard
          title="Your name"
          description={account.email}
          action={
            <Button type="submit" form="account-name" variant="outline" disabled={rename.pending || !name.trim() || name.trim() === account.name}>
              Save
            </Button>
          }
        >
          <form id="account-name" onSubmit={rename.submit} className="grid max-w-sm gap-1.5">
            <Label htmlFor="name">Name</Label>
            <Input id="name" required maxLength={64} value={name} onChange={(e) => setName(e.target.value)} />
            <FormError error={rename.error} />
          </form>
        </SettingsCard>
        <SettingsCard
          title="Password"
          description="Changing it signs out your other devices."
          footer="At least 8 characters."
          action={
            <Button type="submit" form="account-password" disabled={password.pending || !current || next.length < 8}>
              Change password
            </Button>
          }
        >
          <form id="account-password" onSubmit={password.submit} className="grid max-w-sm gap-4">
            <div className="grid gap-1.5">
              <Label htmlFor="current">Current password</Label>
              <Input id="current" type="password" autoComplete="current-password" required value={current} onChange={(e) => setCurrent(e.target.value)} />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="next">New password</Label>
              <Input id="next" type="password" autoComplete="new-password" required minLength={8} maxLength={128} value={next} onChange={(e) => setNext(e.target.value)} />
            </div>
            <FormError error={password.error} />
          </form>
        </SettingsCard>
        <SettingsCard title="Signed-in devices" description="Sign out anything you do not recognise.">
          <ul className="grid divide-y">
            {account.devices.map((d) => (
              <li key={d.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                <div className="grid min-w-0 flex-1 gap-1">
                  <span className="flex items-center gap-2 font-medium">
                    {deviceName(d.agent)}
                    {d.current ? <Badge variant="neutral">This device</Badge> : null}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    Last used <LocalTime at={d.lastSeen} />
                  </span>
                </div>
                {d.current ? null : (
                  <Button variant="outline" onClick={() => void runAction(() => signOutDeviceFn({ data: { sessionId: d.id } }), "Signed out", reload, errorText)}>
                    Sign out
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </SettingsCard>
      </div>
    </>
  );
}
