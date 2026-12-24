import "server-only";
import { addDays, londonInstant } from "@/core/time";
import { asStaff } from "@/db/context";
import type { Database } from "@/db/types";
import type { StaffScope } from "./shop";

export type DiaryBooking = {
  id: string;
  barber_id: string;
  starts_at: Date;
  ends_at: Date;
  status: Database["app"]["Enums"]["booking_status"];
  name_on_booking: string;
  service_name: string;
  price_pence: number;
};

/**
 * One day's live bookings that this person is allowed to see: the whole shop
 * for an owner, their own chair for a barber. The date is the shop's own.
 */
export async function getDaysBookings(
  staff: StaffScope,
  date: string,
  barberId?: string,
): Promise<DiaryBooking[]> {
  return asStaff(
    staff.user_id,
    (tx) => tx<DiaryBooking[]>`
      select b.id, b.barber_id, b.starts_at, b.ends_at, b.status, b.name_on_booking,
             b.price_pence, s.name as service_name
      from app.bookings b
      join app.services s on s.id = b.service_id
      where b.shop_id = ${staff.shop_id}
        and b.starts_at >= ${londonInstant(date, 0)} and b.starts_at < ${londonInstant(addDays(date, 1), 0)}
        and b.status <> 'cancelled'
        ${barberId ? tx`and b.barber_id = ${barberId}` : tx``}
      order by b.starts_at`,
  );
}

export type Barber = { id: string; display_name: string };

/** Working barbers, plus any turned off who still have someone booked in that day. */
export async function getDaysBarbers(staff: StaffScope, date: string): Promise<Barber[]> {
  return asStaff(
    staff.user_id,
    (tx) => tx<Barber[]>`
      select id, display_name from app.barbers
      where shop_id = ${staff.shop_id} and (active or exists (
        select 1 from app.bookings b
        where b.barber_id = barbers.id and b.status <> 'cancelled'
          and b.starts_at >= ${londonInstant(date, 0)} and b.starts_at < ${londonInstant(addDays(date, 1), 0)}
      ))
      order by sort_order, display_name`,
  );
}
