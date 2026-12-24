"use client";

import { useState } from "react";
import { ActionForm, CheckField, useFieldError } from "@/components/action-form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WEEKDAYS, type DayHours } from "@/core/hours";
import { clockOf } from "@/core/time";
import { saveWeek } from "../../actions";

type Day = { works: boolean; start: string; end: string; break: boolean; breakStart: string; breakEnd: string };

const usual: Day = { works: false, start: "09:00", end: "18:00", break: true, breakStart: "13:00", breakEnd: "13:30" };

function toDay(hours: DayHours | undefined): Day {
  const [work, rest] = [hours?.work[0], hours?.breaks[0]];
  if (!work) return usual;
  return {
    works: true, start: clockOf(work.start), end: clockOf(work.end), break: Boolean(rest),
    breakStart: rest ? clockOf(rest.start) : usual.breakStart, breakEnd: rest ? clockOf(rest.end) : usual.breakEnd,
  };
}

export function HoursForm({ barberId, week }: { barberId: string; week: DayHours[] }) {
  const [days, setDays] = useState(() => WEEKDAYS.map((_, index) => toDay(week.find((day) => day.weekday === index + 1))));
  const firstWorking = days.findIndex((day) => day.works);
  const change = (index: number, part: Partial<Day>) =>
    setDays((all) => all.map((day, place) => (place === index ? { ...day, ...part } : day)));
  const copyToAll = (source: Day) => setDays((all) => all.map((day) => (day.works ? source : day)));

  return (
    <ActionForm action={saveWeek.bind(null, barberId)} submit="Save hours">
      <ul className="flex flex-col divide-y rounded-lg border bg-card">
        {days.map((day, index) => (
          <DayRow
            key={index} weekday={index + 1} day={day} change={(part) => change(index, part)}
            copy={index === firstWorking && days.filter((item) => item.works).length > 1 ? () => copyToAll(day) : undefined}
          />
        ))}
      </ul>
    </ActionForm>
  );
}

function DayRow({ weekday, day, change, copy }: {
  weekday: number; day: Day; change: (part: Partial<Day>) => void; copy?: () => void;
}) {
  const name = WEEKDAYS[weekday - 1] ?? "";
  const error = useFieldError(`day-${weekday}`);
  const time = (field: "start" | "end" | "breakStart" | "breakEnd", label: string) => (
    <Input
      type="time" name={`${field}-${weekday}`} aria-label={`${name} ${label}`} required step={300}
      aria-invalid={error ? true : undefined} aria-describedby={`day-${weekday}-error`}
      value={day[field]} onChange={(event) => change({ [field]: event.target.value })}
      className="w-auto min-w-0 flex-1 tabular-nums"
    />
  );
  return (
    <li className="flex flex-col gap-2 px-4 py-2">
      <div className="flex items-center justify-between gap-3">
        <CheckField name={`works-${weekday}`} label={name} className="font-medium"
          checked={day.works} onChange={(event) => change({ works: event.target.checked })} />
        {!day.works && <span className="text-muted-foreground">Off</span>}
      </div>
      {day.works && (
        <div className="flex flex-col gap-2 pb-3 pl-9">
          <div className="flex items-center gap-2">{time("start", "start")}<span>to</span>{time("end", "finish")}</div>
          <CheckField name={`break-${weekday}`} label="Break" aria-label={`${name} break`}
            checked={day.break} onChange={(event) => change({ break: event.target.checked })} />
          {day.break && (
            <div className="flex items-center gap-2">
              {time("breakStart", "break start")}<span>to</span>{time("breakEnd", "break end")}
            </div>
          )}
          {copy && <Button type="button" variant="outline" onClick={copy} className="self-start">Use for every working day</Button>}
        </div>
      )}
      <p id={`day-${weekday}-error`} className="pb-2 text-sm font-medium text-destructive empty:hidden">{error}</p>
    </li>
  );
}
