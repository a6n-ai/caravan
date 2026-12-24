import { deleteWorkspace } from "../services/workspaces";
// Every console operation, each checking its own permission. The *.fns.ts files are the web doors to these.
import type { Env } from "../env";
import { createApiKey, listApps, revokeApiKey } from "../services/api-keys";
import { countExpired, readFieldSettings, readRetention, saveFieldSettings, saveRetention } from "../services/field-settings";
import { readDashboard } from "../services/dashboard";
import { readStartPoint, readTimeZone, saveStartPoint, saveTimeZone } from "../services/org-settings";
import { checkImport, importDeliveries } from "../services/import-deliveries";
import { addByHand, editByHand, fixAddress, listStaffDeliveries, readDeliveryForm, readEditable, removeByHand } from "../services/staff-deliveries";
import { addDrivers, driverRoster, linkDriver, saveDriver } from "../services/drivers";
import { moveStop, placeOnRoute, planDay, publish, readPlanPage } from "../services/planning";
import { cancelInvite, changeRole, inviteMember, listMembers, removeMember } from "../services/members";
import { addTeamMember, createTeam, listTeams, removeTeam, removeTeamMember, renameTeam } from "../services/teams";
import { listRoles, readOrganizationName, renameOrganization } from "../services/organization";
import { permissionGroups } from "../shared/permission-labels";
import type { FieldSettings } from "../shared/delivery-fields";
import type { DriverInput } from "../shared/driver";
import type { OrgRole } from "../shared/roles";
import { requireActor } from "./actor";

export const membersPage = async (env: Env, headers: Headers) =>
  listMembers(env, await requireActor(env, headers, { resource: "member", action: "update" }));

export async function invite(env: Env, headers: Headers, input: { email: string; role: OrgRole }) {
  const p = await requireActor(env, headers, { resource: "invitation", action: "create", write: true });
  return inviteMember(env, p, headers, input);
}

export async function cancelInvitation(env: Env, headers: Headers, input: { invitationId: string }) {
  const p = await requireActor(env, headers, { resource: "invitation", action: "cancel", write: true });
  await cancelInvite(env, p, headers, input.invitationId);
}

export async function setRole(env: Env, headers: Headers, input: { memberId: string; role: OrgRole }) {
  const p = await requireActor(env, headers, { resource: "member", action: "update", write: true });
  await changeRole(env, p, headers, input.memberId, input.role);
}

export async function remove(env: Env, headers: Headers, input: { memberId: string }) {
  const p = await requireActor(env, headers, { resource: "member", action: "delete", write: true });
  await removeMember(env, p, headers, input.memberId);
}

export const teamsPage = async (env: Env, headers: Headers) => listTeams(env, await requireActor(env, headers, { resource: "team", action: "update" }));

export async function addTeam(env: Env, headers: Headers, input: { name: string }) {
  const p = await requireActor(env, headers, { resource: "team", action: "create", write: true });
  await createTeam(env, p, headers, input.name);
}

export async function editTeam(env: Env, headers: Headers, input: { teamId: string; name: string }) {
  const p = await requireActor(env, headers, { resource: "team", action: "update", write: true });
  await renameTeam(env, p, headers, input.teamId, input.name);
}

export async function dropTeam(env: Env, headers: Headers, input: { teamId: string }) {
  const p = await requireActor(env, headers, { resource: "team", action: "delete", write: true });
  await removeTeam(env, p, headers, input.teamId);
}

export async function joinTeam(env: Env, headers: Headers, input: { teamId: string; userId: string }) {
  const p = await requireActor(env, headers, { resource: "team", action: "update", write: true });
  await addTeamMember(env, p, headers, input.teamId, input.userId);
}

export async function leaveTeam(env: Env, headers: Headers, input: { teamId: string; userId: string }) {
  const p = await requireActor(env, headers, { resource: "team", action: "update", write: true });
  await removeTeamMember(env, p, headers, input.teamId, input.userId);
}

export const rolesPage = async (env: Env, headers: Headers) => ({
  roles: await listRoles(env, await requireActor(env, headers, { resource: "organization", action: "update" })),
  groups: permissionGroups(),
});

export const workspacePage = async (env: Env, headers: Headers) =>
  readOrganizationName(env, await requireActor(env, headers, { resource: "organization", action: "update" }));

export async function renameWorkspace(env: Env, headers: Headers, input: { name: string }) {
  const p = await requireActor(env, headers, { resource: "organization", action: "update", write: true });
  await renameOrganization(env, p, headers, input.name);
}

export async function dropWorkspace(env: Env, headers: Headers, input: { slug: string }) {
  const p = await requireActor(env, headers, { resource: "organization", action: "delete", write: true });
  await deleteWorkspace(env, p, headers, input.slug);
}

export const dashboardPage = async (env: Env, headers: Headers) =>
  readDashboard(env, await requireActor(env, headers, { resource: "delivery", action: "read" }));

export const driversPage = async (env: Env, headers: Headers) =>
  driverRoster(env, await requireActor(env, headers, { resource: "driver", action: "read" }));

export async function saveProfile(env: Env, headers: Headers, input: { userId: string; profile: DriverInput }) {
  const p = await requireActor(env, headers, { resource: "driver", action: "write", write: true });
  await saveDriver(env, p, input.userId, input.profile);
}

export async function addDriversByStaff(env: Env, headers: Headers, input: { text: string }) {
  const p = await requireActor(env, headers, { resource: "driver", action: "write", write: true });
  return addDrivers(env, p, input.text);
}

export async function linkDriverByStaff(env: Env, headers: Headers, input: { pendingId: string; userId: string }) {
  const p = await requireActor(env, headers, { resource: "driver", action: "write", write: true });
  await linkDriver(env, p, input.pendingId, input.userId);
}

export const apiKeysPage = async (env: Env, headers: Headers) =>
  listApps(env, await requireActor(env, headers, { resource: "apikey", action: "manage" }));

export async function createKey(env: Env, headers: Headers, input: { name: string }) {
  const p = await requireActor(env, headers, { resource: "apikey", action: "manage", write: true });
  return createApiKey(env, p, input);
}

export async function revokeKey(env: Env, headers: Headers, input: { id: string }) {
  const p = await requireActor(env, headers, { resource: "apikey", action: "manage", write: true });
  await revokeApiKey(env, p, input.id);
}

export const fieldSettingsPage = async (env: Env, headers: Headers) =>
  readFieldSettings(env, await requireActor(env, headers, { resource: "settings", action: "manage" }));

export async function saveFields(env: Env, headers: Headers, input: FieldSettings) {
  const p = await requireActor(env, headers, { resource: "settings", action: "manage", write: true });
  return saveFieldSettings(env, p, input);
}

export const retentionPage = async (env: Env, headers: Headers) =>
  readRetention(env, await requireActor(env, headers, { resource: "settings", action: "manage" }));

export async function saveRetentionDays(env: Env, headers: Headers, input: { days: number }) {
  const p = await requireActor(env, headers, { resource: "settings", action: "manage", write: true });
  await saveRetention(env, p, input.days);
}

export const timeZonePage = async (env: Env, headers: Headers) =>
  readTimeZone(env, await requireActor(env, headers, { resource: "settings", action: "manage" }));

export async function saveTimeZoneOp(env: Env, headers: Headers, input: { zone: string | null }) {
  const p = await requireActor(env, headers, { resource: "settings", action: "manage", write: true });
  await saveTimeZone(env, p, input.zone);
}

export const startPointPage = async (env: Env, headers: Headers) =>
  readStartPoint(env, await requireActor(env, headers, { resource: "settings", action: "manage" }));

export async function saveStartPointOp(env: Env, headers: Headers, input: { value: unknown }) {
  const p = await requireActor(env, headers, { resource: "settings", action: "manage", write: true });
  return saveStartPoint(env, p, input.value);
}

export async function countExpiredPage(env: Env, headers: Headers, input: { days: number }) {
  return countExpired(env, await requireActor(env, headers, { resource: "settings", action: "manage" }), input.days);
}

export const deliveriesPage = async (env: Env, headers: Headers, input: { date: string }) =>
  listStaffDeliveries(env, await requireActor(env, headers, { resource: "delivery", action: "read" }), input.date);

export const deliveryFormPage = async (env: Env, headers: Headers) =>
  readDeliveryForm(env, await requireActor(env, headers, { resource: "delivery", action: "write" }));

export const editableDeliveryPage = async (env: Env, headers: Headers, input: { externalId: string }) =>
  readEditable(env, await requireActor(env, headers, { resource: "delivery", action: "write" }), input.externalId);

export async function fixAddressOp(env: Env, headers: Headers, input: Parameters<typeof fixAddress>[2]) {
  const p = await requireActor(env, headers, { resource: "delivery", action: "write", write: true });
  await fixAddress(env, p, input);
}

export async function addDeliveryOp(env: Env, headers: Headers, input: unknown) {
  const p = await requireActor(env, headers, { resource: "delivery", action: "write", write: true });
  return addByHand(env, p, input);
}

export async function editDeliveryOp(env: Env, headers: Headers, input: unknown) {
  const p = await requireActor(env, headers, { resource: "delivery", action: "write", write: true });
  return editByHand(env, p, input);
}

export async function removeDeliveryOp(env: Env, headers: Headers, input: { externalId: string }) {
  const p = await requireActor(env, headers, { resource: "delivery", action: "write", write: true });
  await removeByHand(env, p, input);
}

export async function checkImportOp(env: Env, headers: Headers, input: unknown) {
  const p = await requireActor(env, headers, { resource: "delivery", action: "write", write: true });
  return checkImport(env, p, input);
}

export async function importOp(env: Env, headers: Headers, input: unknown) {
  const p = await requireActor(env, headers, { resource: "delivery", action: "write", write: true });
  return importDeliveries(env, p, input);
}

export const planPage = async (env: Env, headers: Headers, input: { date: string }) =>
  readPlanPage(env, await requireActor(env, headers, { resource: "route", action: "read" }), input.date);

export async function planOp(env: Env, headers: Headers, input: { date: string; driverIds: string[]; even: boolean }) {
  const p = await requireActor(env, headers, { resource: "route", action: "write", write: true });
  return planDay(env, p, input);
}

export async function moveStopOp(env: Env, headers: Headers, input: { date: string; externalId: string; toDriverId: string; position: number }) {
  const p = await requireActor(env, headers, { resource: "route", action: "write", write: true });
  await moveStop(env, p, input);
}

export async function publishOp(env: Env, headers: Headers, input: { date: string; anyway: boolean }) {
  const p = await requireActor(env, headers, { resource: "route", action: "write", write: true });
  await publish(env, p, input);
}

export async function placeOp(env: Env, headers: Headers, input: { date: string; externalId: string; toDriverId: string }) {
  const p = await requireActor(env, headers, { resource: "route", action: "write", write: true });
  await placeOnRoute(env, p, input);
}
