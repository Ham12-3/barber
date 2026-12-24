"use client";

import { useState } from "react";
import { ActionForm, Field, SelectField } from "@/components/action-form";
import { createTimeOff } from "../../actions";

export function TimeOffForm({ barberId, today }: { barberId: string; today: string }) {
  const [kind, setKind] = useState("days");
  return (
    <ActionForm action={createTimeOff.bind(null, barberId)} submit="Add time off" resetOnSave>
      <SelectField
        name="kind" label="How long" value={kind} onChange={(event) => setKind(event.target.value)}
        options={[{ value: "days", label: "Whole days" }, { value: "part", label: "Part of a day" }]}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field name="from" label={kind === "days" ? "First day off" : "Day"} type="date" min={today} required />
        {kind === "days" && <Field name="to" label="Last day off" type="date" min={today} required />}
      </div>
      {kind === "part" && (
        <div className="grid grid-cols-2 gap-4">
          <Field name="start" label="From" type="time" step={300} required />
          <Field name="end" label="To" type="time" step={300} required />
        </div>
      )}
      <Field name="reason" label="Note (optional)" hint="Only you and this barber see it." maxLength={120} />
    </ActionForm>
  );
}
