import "server-only";
import { tally, type Credit, type CreditedBooking, type Tally } from "@/core/results";
import { addMonths, monthStart } from "@/core/time";
import { asStaff } from "@/db/context";
import type { StaffScope } from "./shop";

export type MonthReport = {
  results: Record<Credit, Tally>;
  costs: {
    /** Millionths of a dollar, as Claude is billed. */
    ai_micros: number;
    ai_cap_pence: number;
    emails: number;
    whatsapp: number;
    whatsapp_cap_pence: number;
    /** What messages have cost, in each currency charged. */
    messaging: { currency: "USD" | "GBP"; micros: number }[];
  };
};

/**
 * One month's results and costs. A booking belongs to the month of its
 * appointment, and a cost to the month it was run up.
 */
export async function getMonthReport(staff: StaffScope, month: string, now: Date): Promise<MonthReport> {
  const [from, to] = [monthStart(month), monthStart(addMonths(month, 1))];
  return asStaff(staff.user_id, async (tx) => {
    const rows = await tx<CreditedBooking[]>`
      select b.id, b.credited_to, b.status, b.starts_at, b.ends_at, b.price_pence, b.name_on_booking,
             s.name as service, br.display_name as barber
      from app.bookings b join app.services s on s.id = b.service_id join app.barbers br on br.id = b.barber_id
      where b.shop_id = ${staff.shop_id} and b.credited_to is not null
        and b.starts_at >= ${from} and b.starts_at < ${to}
      order by b.starts_at`;
    const spent = await tx<{ kind: string; currency: "USD" | "GBP"; count: number; micros: number }[]>`
      select kind, currency, count(*)::integer as count, sum(cost_micros)::float8 as micros from app.usage_records
      where shop_id = ${staff.shop_id} and created_at >= ${from} and created_at < ${to}
      group by kind, currency`;
    const [more] = await tx<{ ai_cap_pence: number; whatsapp_cap_pence: number; emails: number }[]>`
      select ai_cap_pence, whatsapp_cap_pence, (
        select count(*)::integer from app.outbound_messages
        where shop_id = ${staff.shop_id} and channel = 'email' and status = 'sent'
          and sent_at >= ${from} and sent_at < ${to}) as emails
      from app.shops where id = ${staff.shop_id}`;
    const messaging = Map.groupBy(spent.filter((row) => row.kind !== "ai"), (row) => row.currency);
    return {
      results: tally(rows, now),
      costs: {
        ai_micros: spent.filter((row) => row.kind === "ai").reduce((sum, row) => sum + row.micros, 0),
        ai_cap_pence: more?.ai_cap_pence ?? 0,
        emails: more?.emails ?? 0,
        whatsapp: spent.filter((row) => row.kind === "whatsapp").reduce((sum, row) => sum + row.count, 0),
        whatsapp_cap_pence: more?.whatsapp_cap_pence ?? 0,
        messaging: [...messaging].map(([currency, list]) => (
          { currency, micros: list.reduce((sum, row) => sum + row.micros, 0) })),
      },
    };
  });
}
