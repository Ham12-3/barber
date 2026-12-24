import "server-only";
import { PostgresError, type TransactionSql } from "postgres";
import type { BusyPeriod, CalendarPort, ClientAnswer, DiaryEntry, MoveAnswer, StatusAnswer } from "./port";

/** Postgres refused because the time is already taken, held or off. */
export const isClash = (error: unknown) => error instanceof PostgresError && error.code === "23P01";

/** Our own database as the diary, limited to what this transaction may see. */
export function ownDiary(tx: TransactionSql): CalendarPort {
  return {
    async busyPeriods(barberIds, from, to) {
      if (barberIds.length === 0) return [];
      return tx<BusyPeriod[]>`
        select barber_id, lower(during) as starts_at, upper(during) as ends_at, kind = 'booking' as is_booking
        from app.busy_periods
        where barber_id in ${tx(barberIds)}
          and during && tstzrange(${from}::timestamptz, ${to}::timestamptz)`;
    },
    async bookingsBetween(barberIds, from, to) {
      if (barberIds.length === 0) return [];
      return tx<DiaryEntry[]>`
        select id, barber_id, starts_at, ends_at, name_on_booking
        from app.bookings
        where barber_id in ${tx(barberIds)} and status <> 'cancelled' and ends_at > ${from}
          ${to ? tx`and starts_at < ${to}` : tx``}
        order by starts_at`;
    },
    async add(booking) {
      const [row] = await tx<{ id: string }[]>`insert into app.bookings ${tx(booking)} returning id`;
      if (!row) throw new Error("The new booking was not saved");
      return row.id;
    },
    async move(bookingId, to) {
      const [row] = await tx<{ answer: MoveAnswer }[]>`
        select app.staff_move_booking(${bookingId}, ${to.barber_id}, ${to.starts_at}, ${to.ends_at}) as answer`;
      return row?.answer ?? "not_found";
    },
    async setStatus(bookingId, status, now) {
      const [row] = await tx<{ answer: StatusAnswer }[]>`
        select app.staff_set_booking_status(${bookingId}, ${status}, ${now}) as answer`;
      return row?.answer ?? "not_found";
    },
    async changeForClient(proof, bookingId, now, to) {
      const change = tx`${now}, ${to?.barber_id ?? null}, ${to?.starts_at ?? null}, ${to?.ends_at ?? null},
        ${to?.price_pence ?? null}`;
      const [row] = await tx<{ answer: ClientAnswer }[]>`
        select ${"conversationId" in proof
          ? tx`app.client_change_booking(${proof.conversationId}, ${bookingId}, ${change})`
          : tx`app.link_change_booking(${proof.linkHash}, ${change})`} as answer`;
      return row?.answer ?? "not_found";
    },
  };
}
