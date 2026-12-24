import { ActionForm, CheckField, Field } from "@/components/action-form";
import { poundsInput } from "@/core/money";
import type { Service } from "@/services/menu";
import { saveServiceDetails } from "../actions";

export function ServiceForm({ service }: { service?: Service }) {
  return (
    <ActionForm action={saveServiceDetails.bind(null, service?.id ?? null)} submit={service ? "Save service" : "Add service"}>
      <Field name="name" label="Name" defaultValue={service?.name} required maxLength={80} />
      <Field name="description" label="Description (optional)" defaultValue={service?.description} maxLength={300} />
      <div className="grid grid-cols-2 gap-4">
        <Field name="price_pence" label="Price (£)" inputMode="decimal" required
          defaultValue={service && poundsInput(service.price_pence)} />
        <Field name="duration_minutes" label="Minutes" inputMode="numeric" required defaultValue={service?.duration_minutes} />
      </div>
      <CheckField name="active" label="Clients can book this" defaultChecked={service?.active ?? true} />
    </ActionForm>
  );
}
