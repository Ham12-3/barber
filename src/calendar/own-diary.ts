import "server-only";
import type { TransactionSql } from "postgres";
import type { BusyPeriod, CalendarPort, DiaryEntry } from "./port";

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
  };
}
