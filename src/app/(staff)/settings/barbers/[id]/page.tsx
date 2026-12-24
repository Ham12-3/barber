import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireOwner } from "@/auth/session";
import { ActionForm, CheckField, Field } from "@/components/action-form";
import { PageHeading, Section } from "@/components/page-heading";
import { TimeOffRow } from "@/components/time-off-list";
import { londonDate } from "@/core/time";
import { getBarber } from "@/services/barbers";
import { listTimeOff } from "@/services/time-off";
import { deleteLogin, deleteTimeOff, saveBarber, sendInvitation } from "../../actions";
import { id as idSchema } from "../../forms";
import { HoursForm } from "./hours-form";
import { OfferedForm } from "./offered-form";
import { TimeOffForm } from "./time-off-form";

export const metadata: Metadata = { title: "Barber" };

export default async function BarberPage({ params }: PageProps<"/settings/barbers/[id]">) {
  const owner = await requireOwner();
  const id = idSchema.safeParse((await params).id);
  if (!id.success) notFound();
  const [barber, timeOff] = await Promise.all([getBarber(owner, id.data), listTimeOff(owner, id.data)]);
  if (!barber) notFound();

  return (
    <main className="py-6">
      <PageHeading title={barber.display_name} back={{ href: "/settings/barbers", label: "Barbers" }} />
      <nav aria-label="On this page" className="-mt-3 mb-6">
        <ul className="flex flex-wrap gap-x-5">
          {[["working-hours", "Hours"], ["time-off", "Time off"], ["services", "Services"], ["login", "Login"]].map(([target, label]) => (
            <li key={target}>
              <a href={`#${target}`} className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4">{label}</a>
            </li>
          ))}
        </ul>
      </nav>
      <ActionForm action={saveBarber.bind(null, barber.id)} submit="Save">
        <Field name="display_name" label="Name clients will see" defaultValue={barber.display_name} required maxLength={80} autoComplete="off" />
        <CheckField name="active" label="Taking bookings" defaultChecked={barber.active} />
      </ActionForm>

      <Section title="Working hours">
        <HoursForm barberId={barber.id} week={barber.week} />
      </Section>

      <Section title="Time off">
        {timeOff.length === 0 && <p className="mb-6 text-muted-foreground">Nothing booked off.</p>}
        <ul className="mb-6 flex flex-col gap-2 empty:hidden">
          {timeOff.map((item) => (
            <TimeOffRow key={item.id} startsAt={item.starts_at} endsAt={item.ends_at} reason={item.reason}>
              {item.is_closure ? <span className="text-sm text-muted-foreground">Whole shop</span>
                : <ActionForm action={deleteTimeOff.bind(null, item.id)} submit="Remove" variant="outline" />}
            </TimeOffRow>
          ))}
        </ul>
        <TimeOffForm barberId={barber.id} today={londonDate(new Date())} />
      </Section>

      <Section title="Services" intro="Leave price or minutes blank to use the usual ones.">
        {barber.services.length === 0 ? <p className="text-muted-foreground">Add a service in Settings first.</p>
          : <OfferedForm barberId={barber.id} services={barber.services} />}
      </Section>

      <Section title="Login" intro="Lets them see their own day. They can't see client contact details or other barbers.">
        {barber.login ? (
          <div className="flex flex-col gap-5">
            <p>
              <span className="font-medium break-all">{barber.login.email}</span>
              <span className="block text-sm text-muted-foreground">
                {barber.login.accepted ? "Can sign in" : "Invited, but hasn't chosen a password yet"}
              </span>
            </p>
            {!barber.login.accepted && (
              <ActionForm action={sendInvitation.bind(null, barber.id)} submit="Send the invitation again" variant="outline">
                <input type="hidden" name="email" value={barber.login.email} />
              </ActionForm>
            )}
            <ActionForm
              action={deleteLogin.bind(null, barber.id)} submit="Remove login" variant="destructive"
              confirm={`Remove ${barber.display_name}'s login? They will be signed out straight away.`}
            />
          </div>
        ) : (
          <ActionForm action={sendInvitation.bind(null, barber.id)} submit="Send invitation">
            <Field name="email" label="Their email address" type="email" required autoComplete="off" />
          </ActionForm>
        )}
      </Section>
    </main>
  );
}
