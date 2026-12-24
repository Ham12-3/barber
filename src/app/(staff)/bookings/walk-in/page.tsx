import type { Metadata } from "next";
import { homeFor, requireStaff } from "@/auth/session";
import { ActionForm, Field, SelectField } from "@/components/action-form";
import { Notice } from "@/components/notice";
import { PageHeading } from "@/components/page-heading";
import { bookableBy } from "../choices";
import { seatWalkIn } from "../actions";

export const metadata: Metadata = { title: "Walk-in" };

export default async function WalkInPage() {
  const staff = await requireStaff();
  const services = await bookableBy(staff);
  const barbers = [...new Map(services.flatMap((service) => service.barbers).map((item) => [item.id, item.name]))];
  return (
    <main className="py-6">
      <PageHeading title="Walk-in" back={{ href: homeFor(staff), label: "Diary" }}>Starts now.</PageHeading>
      {services.length === 0 ? <Notice>There are no services to book yet. The owner can add them in Settings.</Notice> : (
        <ActionForm action={seatWalkIn} submit="Start now" large>
          {staff.role === "owner"
            ? <SelectField name="barber" label="Barber" defaultValue={staff.barber_id ?? undefined}
                options={barbers.map(([value, label]) => ({ value, label }))} />
            : <input type="hidden" name="barber" value={staff.barber_id ?? ""} />}
          <SelectField name="service" label="Service" options={services.map((item) => ({ value: item.id, label: item.name }))} />
          <Field name="name" label="Name (optional)" maxLength={120} autoComplete="off" />
        </ActionForm>
      )}
    </main>
  );
}
