import { Button } from "@foundry/ui/button";
import { Calendar } from "@foundry/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@foundry/ui/popover";
import { CalendarIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useState } from "react";
import { isDate } from "../shared/shown-day";
import { shiftDate } from "../shared/time-zone";

// @foundry/ui's DatePicker has the same body, but it imports the @foundry/commons barrel, which pulls the server logger (pino) into the browser bundle and breaks the page. Swap back to it once Foundry imports `@foundry/commons` subpaths instead.
export function DayPicker({ value, onChange }: { value: string; onChange: (iso: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" className="justify-start gap-2 font-normal tabular-nums" />}>
        <CalendarIcon className="size-4 text-muted-foreground" />
        {new Date(`${value}T00:00:00`).toLocaleDateString("en-CA", { month: "short", day: "numeric", year: "numeric" })}
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          value={value}
          onValueChange={(next) => {
            if (typeof next === "string") onChange(next);
            setOpen(false);
          }}
          autoFocus
        />
      </PopoverContent>
    </Popover>
  );
}

/** Previous, the day, Next and Today: the same on every screen that shows one day. */
export function DayNav({ date, isToday, onChange, onToday }: { date: string; isToday: boolean; onChange: (iso: string) => void; onToday: () => void }) {
  return (
    <div role="group" aria-label="Day" className="flex items-center gap-2">
      <Button variant="outline" size="icon" aria-label="Previous day" onClick={() => onChange(shiftDate(date, -1))}>
        <ChevronLeftIcon />
      </Button>
      <DayPicker value={date} onChange={(iso) => isDate(iso) && onChange(iso)} />
      <Button variant="outline" size="icon" aria-label="Next day" onClick={() => onChange(shiftDate(date, 1))}>
        <ChevronRightIcon />
      </Button>
      <Button variant="outline" disabled={isToday} onClick={onToday}>
        Today
      </Button>
    </div>
  );
}
