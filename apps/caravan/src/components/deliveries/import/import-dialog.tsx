import { FormError } from "@foundry/ui/admin/form-error";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@foundry/ui/dialog";
import { useCallback, useEffect, useRef, useState } from "react";
import { getDeliveryForm } from "../../../console/deliveries.fns";
import type { Separator } from "../../../shared/csv";
import { guessMapping, importTargets, type DateFormat, type Mapping, type Target } from "../../../shared/csv-import";
import { errorText } from "../../lib/error-text";
import { ChooseStep } from "./choose-step";
import { MapStep } from "./map-step";
import { PreviewStep, type Checked } from "./preview-step";
import type { Table } from "./prepare";
import { ResultStep } from "./result-step";

const STEPS = ["Choose a file", "Match columns", "Check", "Result"] as const;

type Loaded = { table: Table; separator: Separator; name: string };

function Flow({ lock, report, onClose }: { lock: (locked: boolean) => void; report: (days: string[]) => void; onClose: () => void }) {
  const [targets, setTargets] = useState<Target[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const [file, setFile] = useState<Loaded | null>(null);
  const [mapping, setMapping] = useState<Mapping>([]);
  const [format, setFormat] = useState<DateFormat | null>(null);
  const [checked, setChecked] = useState<Checked | null>(null);

  useEffect(() => {
    let current = true;
    getDeliveryForm().then(
      (form) => current && setTargets(importTargets(form)),
      (err) => current && setLoadError(errorText(err)),
    );
    return () => {
      current = false;
    };
  }, []);

  if (loadError) return <FormError error={loadError} />;
  if (!targets) return <p role="status" className="text-sm text-muted-foreground">Loading.</p>;

  return (
    <div className="grid gap-3">
      <p className="text-xs text-muted-foreground">{`Step ${step + 1} of ${STEPS.length}: ${STEPS[step]}`}</p>
      {step === 0 ? (
        <ChooseStep
          chosen={file?.name ?? null}
          onLoaded={(table, separator, name) => {
            setFile({ table, separator, name });
            setMapping(guessMapping(table.headers, targets));
            setFormat(null);
            setStep(1);
          }}
        />
      ) : null}
      {step === 1 && file ? (
        <MapStep table={file.table} targets={targets} mapping={mapping} format={format} onMapping={setMapping} onFormat={setFormat} onBack={() => setStep(0)} onContinue={() => setStep(2)} />
      ) : null}
      {step === 2 && file ? (
        <PreviewStep
          table={file.table}
          targets={targets}
          mapping={mapping}
          format={format}
          decimalComma={file.separator === ";"}
          onBack={() => setStep(1)}
          onImport={(c) => {
            setChecked(c);
            setStep(3);
          }}
        />
      ) : null}
      {step === 3 && checked ? <ResultStep checked={checked} lock={lock} report={report} onClose={onClose} /> : null}
    </div>
  );
}

/** Imports deliveries from a file in four steps; `onDone` gets the days that were saved, whichever way the dialog is closed after an import. */
export function ImportDeliveries({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (open: boolean) => void; onDone: (days: string[]) => void }) {
  const [locked, setLocked] = useState(false);
  const saved = useRef<string[] | null>(null);
  const report = useCallback((days: string[]) => void (saved.current = days), []);
  const close = (next: boolean) => {
    if (!next) {
      if (locked) return;
      const days = saved.current;
      saved.current = null;
      if (days) onDone(days);
    }
    onOpenChange(next);
  };
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent showCloseButton={!locked} className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Import file</DialogTitle>
        </DialogHeader>
        <Flow lock={setLocked} report={report} onClose={() => close(false)} />
      </DialogContent>
    </Dialog>
  );
}
