"use client";

import { CheckField, useFieldError } from "@/components/action-form";
import { WEEKDAYS } from "@/core/hours";

/** All ticked to start with, so most people have nothing to do. */
export function Weekdays() {
  const error = useFieldError("weekdays");
  return (
    <fieldset aria-describedby="weekdays-help">
      <legend className="mb-1 text-sm font-medium">Days that suit you</legend>
      <div className="grid grid-cols-2 gap-x-4">
        {WEEKDAYS.map((name, index) => (
          <CheckField key={name} name="weekdays" value={index + 1} label={name} defaultChecked aria-invalid={error ? true : undefined} />
        ))}
      </div>
      <p id="weekdays-help" className="text-sm font-medium text-destructive empty:hidden">{error}</p>
    </fieldset>
  );
}
