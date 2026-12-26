import { FormError } from "@foundry/ui/admin/form-error";
import { Button } from "@foundry/ui/button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@foundry/ui/command";
import { Label } from "@foundry/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@foundry/ui/popover";
import { toast } from "@foundry/ui/toast";
import { useRouter } from "@tanstack/react-router";
import { ChevronsUpDownIcon } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";
import { saveTimeZoneFn } from "../../console/settings.fns";
import { formatDay, formatIn, todayIn, zoneChoices, zoneLabel, zoneNames } from "../../shared/time-zone";
import { useSubmit } from "../lib/use-submit";

// A name no zone can have (zones contain a slash), so it stands for "not set".
const UTC = "UTC";
const label = (value: string) => (value === UTC ? "UTC (default)" : zoneLabel(value));

export function TimeZoneForm({ zone }: { zone: string | null }) {
  const router = useRouter();
  const valueId = useId();
  const current = zone ?? UTC;
  const [value, setValue] = useState(current);
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState<number | null>(null);

  // The saved zone is kept as saved (workerd lists Asia/Calcutta, not Asia/Kolkata) and its twin name is dropped.
  const names = useMemo(() => [UTC, ...zoneChoices(zoneNames(), zone)], [zone]);

  // After mount, so the server's and the browser's first render agree.
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const { pending, error, onSubmit } = useSubmit(async () => {
    await saveTimeZoneFn({ data: { zone: value === UTC ? null : value } });
    toast.success("Time zone saved");
    await router.invalidate();
  });

  const preview = value === UTC ? null : value;

  return (
    <form onSubmit={onSubmit} className="grid max-w-xs gap-3 px-4">
      <div className="grid gap-1.5">
        <Label id="time-zone-label">Time zone</Label>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger render={<Button variant="outline" role="combobox" aria-labelledby={`time-zone-label ${valueId}`} aria-expanded={open} className="w-full justify-between border-(--control-border,var(--input)) font-normal dark:border-(--control-border,var(--input))" />}>
            <span id={valueId} className="truncate">{label(value)}</span>
            <ChevronsUpDownIcon className="text-muted-foreground" />
          </PopoverTrigger>
          <PopoverContent className="w-(--anchor-width) p-0">
            <Command>
              <CommandInput placeholder="Search places" />
              <CommandList>
                <CommandEmpty className="empty:hidden">No matches.</CommandEmpty>
                {names.map((name) => (
                  <CommandItem
                    key={name}
                    value={name}
                    label={label(name)}
                    data-checked={name === value}
                    onSelect={() => {
                      setValue(name);
                      setOpen(false);
                    }}
                  >
                    {label(name)}
                  </CommandItem>
                ))}
              </CommandList>
            </Command>
          </PopoverContent>
        </Popover>
        {now === null ? null : <p className="text-sm text-muted-foreground">Now: {formatDay(todayIn(preview, now))}, {formatIn(preview, now).slice("YYYY-MM-DD ".length)}</p>}
      </div>
      <p className="text-xs text-muted-foreground">Changing the zone can move a day's clean-up of customer details a day or more earlier or later.</p>
      <FormError error={error} />
      <div>
        <Button type="submit" disabled={pending || value === current}>
          Save
        </Button>
      </div>
    </form>
  );
}
