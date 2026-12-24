import { PageHeader } from "@foundry/ui/admin/page-header";
import { type DirectoryItem, SettingsDirectory } from "@foundry/ui/admin/settings-directory";
import { createFileRoute } from "@tanstack/react-router";
import { Building2, KeyRound, ShieldCheck, Truck, Users, UsersRound } from "lucide-react";
import { requirePage } from "../../components/lib/require-page";
import { type ConsolePath, pagesFor } from "../../shared/pages";

export const Route = createFileRoute("/_app/settings/")({
  beforeLoad: ({ context }) => requirePage(context.shell, "/settings"),
  component: Directory,
});

type Entry = Omit<DirectoryItem, "to"> & { to: ConsolePath };

const GROUPS: { title: string; items: Entry[] }[] = [
  {
    title: "People",
    items: [
      { to: "/settings/members", label: "Members", description: "Invite people and choose what they can do", icon: Users, tone: "blue" },
      { to: "/settings/teams", label: "Teams", description: "Group people who work together", icon: UsersRound, tone: "indigo" },
      { to: "/settings/roles", label: "Roles", description: "See what each role can do", icon: ShieldCheck, tone: "teal" },
    ],
  },
  {
    title: "Workspace",
    items: [
      { to: "/settings/workspace", label: "Workspace", description: "The name your team sees", icon: Building2, tone: "gray" },
      { to: "/settings/delivery", label: "Delivery", description: "Start point, time zone, delivery fields and how long records are kept", icon: Truck, tone: "orange" },
      { to: "/api-keys", label: "Connected apps", description: "Let other software send deliveries", icon: KeyRound, tone: "green" },
    ],
  },
];

function Directory() {
  const { shell } = Route.useRouteContext();
  const open = new Set<string>(pagesFor(shell.roles).map((p) => p.to));
  return (
    <>
      <PageHeader crumbs={[{ label: "Settings" }]} />
      <SettingsDirectory search="Find a setting" groups={GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => open.has(i.to)) }))} />
    </>
  );
}
