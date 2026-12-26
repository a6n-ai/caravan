import type { Delivery, DeliveryLocation } from "@caravan/sdk";
import type { ActivityLine } from "./activity";
import type { FieldSettings, OwnField } from "./delivery-fields";
import type { DriverInput } from "./driver";
import type { PlanChange } from "./plan-edit";
import type { OrgRole } from "./roles";

export type OrgRef = { id: string; name: string };

export type Shell = {
  user: { name: string; email: string };
  organization: OrgRef | null;
  organizations: OrgRef[];
  roles: OrgRole[];
  /** Owns a workspace and is under the limit. */
  canCreateWorkspace: boolean;
  pendingInviteId: string | null;
  timeZone: string | null;
};

export type MembersPage = {
  members: { id: string; name: string; email: string; role: OrgRole | null; manageable: boolean }[];
  invites: { id: string; email: string; role: OrgRole | null; cancellable: boolean }[];
  assignable: OrgRole[];
};

export type RosterRow = { userId: string; name: string; email: string; profile: DriverInput | null; pending: boolean; note: string | null };

export type DriversPage = { drivers: RosterRow[]; invites: { email: string }[] };

export type ApiKeyRow = { id: string; name: string; start: string | null; createdAt: string };

export const APP_WINDOW_DAYS = 30;

export type AppRow = ApiKeyRow & { kind: "key"; lastAt: string | null; deliveries: number };

export type DashboardPage = {
  today: { date: string; deliveries: number; driversOnShift: number; lookingUp: number; notFound: number };
  apps: AppRow[] | null;
  // An item is null when its page is not the viewer's; the card is null when all is done or nothing is theirs.
  gettingStarted: { fields: boolean | null; driver: boolean | null; app: boolean | null } | null;
  activity: ActivityLine[] | null;
};

export type DeliveryRow = {
  externalId: string;
  name: string;
  address: string;
  pin: DeliveryLocation["status"];
  pinSource: DeliveryLocation["source"];
  point: DeliveryLocation["point"];
  from: "app" | "hand" | "file";
  /** Who drives it, once its day is published. */
  driver: string | null;
};

/** A hand delivery as the edit form shows it: no pin, no opt-out flag, no revision. */
export type EditableDelivery = Omit<Pick<Delivery, "externalId" | "date" | "name" | "phone" | "email" | "address" | "notes" | "serviceMinutes" | "orderRef" | "brand" | "window" | "load" | "fields">, "name"> & { name: string | null };

/** What the add form needs: the fields in force, with retired fields and retired choices left out. */
export type DeliveryForm = { builtIn: FieldSettings["builtIn"]; own: OwnField[]; defaultServiceMinutes: number };

/** Minutes from midnight, as in the plan itself. */
export type PlanDriver = { driverId: string; label: string; shiftStart: number; shiftEnd: number };
/** `position` counts from 0, as a move asks for it. */
export type PlanStopRow = {
  externalId: string;
  position: number;
  arrival: number;
  name: string;
  address: string;
  detailsRemoved: boolean;
  lat: number | null;
  lng: number | null;
  change: PlanChange["kind"] | null;
};
export type PlanRouteRow = { driver: PlanDriver; stops: PlanStopRow[]; driveMinutes: number; finish: number | null; warning: string | null };
type Named = { externalId: string; name: string; address: string };
export type PlanPage = {
  date: string;
  configured: boolean;
  startPoint: { lat: number; lng: number } | null;
  drivers: PlanDriver[];
  deliveries: number;
  needsPin: Named[];
  plan: {
    status: "draft" | "published";
    plannedAt: number;
    publishedAt: number | null;
    engine: string;
    routes: PlanRouteRow[];
    unassigned: (Named & { reason: string })[];
    notOnRoute: Named[];
    removed: PlanStopRow[];
    publishGate: { ok: true } | { ok: false; reason: string; count: number };
  } | null;
};

export type TeamsPage = {
  teams: { id: string; name: string; locked: boolean; members: { userId: string; name: string }[] }[];
  people: { id: string; name: string; email: string; role: OrgRole | null }[];
};

export type Account = { name: string; email: string; devices: { id: string; agent: string; lastSeen: number; current: boolean }[] };
