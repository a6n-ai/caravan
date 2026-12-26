import { formatDay } from "../../shared/time-zone";
import { ConfirmDialog } from "@foundry/ui/admin/confirm-dialog";
import { PageHeader } from "@foundry/ui/admin/page-header";
import { Toolbar } from "@foundry/ui/admin/toolbar";
import { Badge } from "@foundry/ui/badge";
import { Button } from "@foundry/ui/button";
import { Checkbox } from "@foundry/ui/checkbox";
import { Label } from "@foundry/ui/label";
import { Switch } from "@foundry/ui/switch";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import type { PlanPage } from "../../shared/console";
import { planActionLabel, publishSentence, summaryLine } from "../../shared/plan-view";
import { DayNav } from "../day-picker";

const UNAVAILABLE = "Planning is not available yet.";

export function PlanHeader({
  page,
  isToday,
  canWrite,
  busy,
  onDay,
  onToday,
  plan,
  publish,
}: {
  page: PlanPage;
  isToday: boolean;
  canWrite: boolean;
  busy: boolean;
  onDay: (iso: string) => void;
  onToday: () => void;
  plan: (driverIds: string[], even: boolean) => Promise<void>;
  publish: (anyway: boolean) => Promise<void>;
}) {
  const evenId = useId();
  // Unticked drivers are kept, not ticked ones, so a driver added meanwhile starts ticked.
  const [off, setOff] = useState<string[]>([]);
  const [even, setEven] = useState(true);
  const [confirmPlan, setConfirmPlan] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const [anyway, setAnyway] = useState(false);
  const chosen = page.drivers.filter((d) => !off.includes(d.driverId)).map((d) => d.driverId);
  const published = page.plan?.status === "published";
  const gate = page.plan?.publishGate;
  const gated = !!gate && !gate.ok;

  const blocker = !page.configured
    ? UNAVAILABLE
    : !page.startPoint
      ? "Set the start point in Settings first."
      : page.drivers.length === 0
        ? "There are no active drivers. Add one on Drivers."
        : chosen.length === 0
          ? "Choose at least one driver."
          : null;

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Plan" }]}
        description={summaryLine(page)}
        badge={page.plan ? <Badge variant={published ? "success" : "neutral"}>{published ? "Published" : "Draft"}</Badge> : undefined}
        actions={
          canWrite ? (
            <>
              <Button disabled={busy || blocker !== null} onClick={() => (published ? setConfirmPlan(true) : void plan(chosen, even).catch(() => undefined))}>
                {busy ? "Working…" : planActionLabel(page)}
              </Button>
              {page.plan && !published ? (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setAnyway(false);
                    setConfirmPublish(true);
                  }}
                >
                  Publish
                </Button>
              ) : null}
            </>
          ) : null
        }
      />
      <Toolbar filters={<DayNav date={page.date} isToday={isToday} onChange={onDay} onToday={onToday} />} />
      {canWrite ? (
        <div className="grid gap-3 px-4 pb-3">
          <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2" disabled={busy}>
            <legend className="sr-only">Drivers to plan with</legend>
            <span className="text-sm font-medium">Drivers</span>
            {page.drivers.length === 0 ? <span className="text-sm text-muted-foreground">No active drivers.</span> : null}
            {page.drivers.map((d) => (
              <TickBox key={d.driverId} label={d.label} checked={!off.includes(d.driverId)} onChange={(on) => setOff((prev) => (on ? prev.filter((x) => x !== d.driverId) : [...prev, d.driverId]))} />
            ))}
            <span className="flex items-center gap-2">
              <Switch id={evenId} checked={even} onCheckedChange={setEven} disabled={busy} />
              <Label htmlFor={evenId}>Even out the routes</Label>
            </span>
          </fieldset>
          {blocker ? (
            <p className="text-sm text-muted-foreground">
              {blocker}
              {blocker.startsWith("Set the start point") ? (
                <>
                  {" "}
                  <Link to="/settings/delivery" className="underline underline-offset-4">
                    Open Settings
                  </Link>
                </>
              ) : null}
            </p>
          ) : null}
        </div>
      ) : null}
      <ConfirmDialog
        open={confirmPlan}
        onOpenChange={setConfirmPlan}
        title="Plan again?"
        description={`This replaces the published routes for ${formatDay(page.date)}. The day stays unpublished until you publish it again.`}
        confirmLabel="Plan again"
        onConfirm={() => plan(chosen, even)}
      />
      <ConfirmDialog
        open={confirmPublish}
        onOpenChange={setConfirmPublish}
        title="Publish these routes?"
        description={publishSentence(page)}
        confirmLabel="Publish"
        destructive={false}
        confirmDisabled={gated && !anyway}
        onConfirm={() => publish(anyway)}
      >
        {gated ? (
          <TickBox label="Publish anyway" checked={anyway} onChange={setAnyway} />
        ) : null}
      </ConfirmDialog>
    </>
  );
}

function TickBox({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  const id = useId();
  return (
    <span className="flex items-center gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onChange(v === true)} />
      <Label htmlFor={id}>{label}</Label>
    </span>
  );
}
