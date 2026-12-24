"use client";

import { useState } from "react";
import { ActionForm, CheckField, Field } from "@/components/action-form";
import { formatPence, poundsInput } from "@/core/money";
import type { OfferedService } from "@/services/barbers";
import { saveOffered } from "../../actions";

export function OfferedForm({ barberId, services }: { barberId: string; services: OfferedService[] }) {
  return (
    <ActionForm action={saveOffered.bind(null, barberId)} submit="Save services">
      <ul className="flex flex-col divide-y rounded-lg border bg-card">
        {services.map((service) => <Row key={service.service_id} service={service} />)}
      </ul>
    </ActionForm>
  );
}

function Row({ service }: { service: OfferedService }) {
  const [offered, setOffered] = useState(service.offered);
  const id = service.service_id;
  return (
    <li className="px-4 py-2">
      <input type="hidden" name="service" value={id} />
      <CheckField name={`offered-${id}`} label={service.name} className="font-medium"
        checked={offered} onChange={(event) => setOffered(event.target.checked)} />
      {offered && (
        <div className="grid grid-cols-2 gap-3 pb-3 pl-9">
          <Field name={`price-${id}`} label="Own price (£)" aria-label={`${service.name}: own price in pounds`} inputMode="decimal"
            placeholder={`Usual ${formatPence(service.standard_pence)}`}
            defaultValue={service.price_pence === null ? "" : poundsInput(service.price_pence)} />
          <Field name={`minutes-${id}`} label="Own minutes" aria-label={`${service.name}: own minutes`} inputMode="numeric"
            placeholder={`Usual ${service.standard_minutes}`} defaultValue={service.duration_minutes ?? ""} />
        </div>
      )}
    </li>
  );
}
