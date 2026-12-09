import type { DriverInput } from "./driver";
import type { OrgRole } from "./roles";

export type OrgRef = { id: string; name: string };

export type Shell = {
  user: { name: string; email: string };
  organization: OrgRef | null;
  organizations: OrgRef[];
  roles: OrgRole[];
  pendingInviteId: string | null;
};

export type MembersPage = {
  members: { id: string; name: string; email: string; role: OrgRole | null; manageable: boolean }[];
  invites: { id: string; email: string; role: OrgRole | null; cancellable: boolean }[];
  assignable: OrgRole[];
};

export type RosterRow = { userId: string; name: string; email: string; profile: DriverInput | null };

export type DriversPage = { drivers: RosterRow[]; invites: { email: string }[] };

export type ApiKeyRow = { id: string; name: string; start: string | null; createdAt: string };

export const APP_WINDOW_DAYS = 30;

export type AppRow = ApiKeyRow & { kind: "key"; lastAt: string | null; deliveries: number };
