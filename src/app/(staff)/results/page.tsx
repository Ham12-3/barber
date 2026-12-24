import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { requireOwner } from "@/auth/session";
import { Details } from "@/components/details";
import { Notice } from "@/components/notice";
import { PageHeading, Section } from "@/components/page-heading";
import { Button } from "@/components/ui/button";
import { formatMicros, formatPence } from "@/core/money";
import { CREDITS, type Credit, type CreditedBooking, type Tally } from "@/core/results";
import { addMonths, formatDate, formatMonth, formatTime, londonMonth } from "@/core/time";
import { getMonthReport } from "@/services/reporting";

export const metadata: Metadata = { title: "Results" };

const asked = z.object({ month: z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/).optional().catch(undefined) });

const words: Record<Credit, { title: string; how: string }> = {
  ai: { title: "Booked by the assistant", how: "Each came from one chat." },
  waitlist: { title: "Cancelled slots refilled", how: "Each came from one waitlist offer." },
  winback: { title: "Clients won back", how: "Each was booked by that client, from the link in your message." },
};

export default async function ResultsPage({ searchParams }: PageProps<"/results">) {
  const owner = await requireOwner();
  const now = new Date();
  const month = asked.parse(await searchParams).month ?? londonMonth(now);
  const { results, costs } = await getMonthReport(owner, month, now);
  const next = addMonths(londonMonth(now), 1);
  return (
    <main className="py-6">
      <PageHeading title="Results">Only bookings we can trace to their cause are counted.</PageHeading>
      <nav aria-label="Month" className="mb-6 flex items-center justify-between gap-3">
        <Step to={addMonths(month, -1)} label="Earlier" />
        <p className="text-lg font-semibold">{formatMonth(month)}</p>
        {month < next ? <Step to={addMonths(month, 1)} label="Later" /> : <span className="w-20" />}
      </nav>
      <div className="flex flex-col gap-4">
        {CREDITS.map((credit) => <Result key={credit} credit={credit} result={results[credit]} />)}
      </div>
      <p className="mt-4 text-sm text-muted-foreground">
        A booking counts in the month of its appointment. The amount is for visits marked as done.
      </p>
      <Section title="Costs">
        <Details rows={[
          ["Assistant", `${formatMicros(costs.ai_micros, "USD")} (stops at ${formatPence(costs.ai_cap_pence)})`],
          ["Emails sent", costs.emails],
          ["WhatsApp messages sent", costs.whatsapp],
          ["Cost of messages", costs.messaging.length === 0
            ? "Nothing charged"
            : `${costs.messaging.map((item) => formatMicros(item.micros, item.currency)).join(" and ")} (WhatsApp stops at ${formatPence(costs.whatsapp_cap_pence)})`],
        ]} />
        <p className="mt-3 text-sm text-muted-foreground">
          The assistant is billed in US dollars. To be safe, we count each dollar as a pound towards the limit. One-time codes
          aren&apos;t included in the emails. A WhatsApp message counts at Meta&apos;s full price until Meta says it was free.
        </p>
      </Section>
    </main>
  );
}

const Step = ({ to, label }: { to: string; label: string }) => (
  <Button asChild variant="outline"><Link href={`/results?month=${to}`} aria-label={`${label}, ${formatMonth(to)}`}>{label}</Link></Button>
);

function Result({ credit, result }: { credit: Credit; result: Tally }) {
  const { title, how } = words[credit];
  const notes = [
    result.upcoming > 0 && `${result.upcoming} still to come, worth ${formatPence(result.upcoming_pence)}`,
    result.unmarked > 0 && `${result.unmarked} not marked as done yet`,
    result.lost > 0 && `${result.lost} cancelled or missed, not counted`,
  ].filter((note) => note !== false);
  return (
    <section aria-labelledby={credit} className="rounded-lg border bg-card p-4">
      <h2 id={credit} className="text-lg font-medium">{title}</h2>
      <p className="mt-2 flex items-baseline justify-between gap-4">
        <span className="text-4xl font-semibold tabular-nums">{formatPence(result.completed_pence)}</span>
        <span className="text-right">{result.completed} {result.completed === 1 ? "visit" : "visits"}</span>
      </p>
      {notes.map((note) => <p key={note} className="mt-1 text-muted-foreground">{note}</p>)}
      {result.bookings.length === 0 ? <div className="mt-3"><Notice>None this month.</Notice></div> : (
        <details className="mt-3">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium text-primary underline underline-offset-4">
            See {result.bookings.length === 1 ? "the booking" : `all ${result.bookings.length} bookings`}
          </summary>
          <p className="mb-2 text-sm text-muted-foreground">{how}</p>
          <ul className="divide-y">
            {result.bookings.map((booking) => <Row key={booking.id} booking={booking} />)}
          </ul>
        </details>
      )}
    </section>
  );
}

const states = { confirmed: "", completed: "Done", no_show: "No-show", cancelled: "Cancelled" };

const Row = ({ booking }: { booking: CreditedBooking }) => (
  <li>
    <Link href={`/bookings/${booking.id}`} className="flex min-h-14 items-center justify-between gap-4 py-2 hover:bg-muted">
      <span className="min-w-0">
        <span className="block truncate font-medium">{booking.name_on_booking}</span>
        <span className="block text-sm text-muted-foreground">
          {formatDate(booking.starts_at)}, {formatTime(booking.starts_at)}. {booking.service} with {booking.barber}
        </span>
      </span>
      <span className="shrink-0 text-right">
        <span className="block tabular-nums">{formatPence(booking.price_pence)}</span>
        <span className="block text-sm">{states[booking.status]}</span>
      </span>
    </Link>
  </li>
);
