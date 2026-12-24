import "server-only";
import { asStaff } from "@/db/context";
import type { Database } from "@/db/types";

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
 * Today's live bookings that this person is allowed to see: the whole shop for
 * an owner, their own chair for a barber. "Today" is the date in London.
 */
export async function getTodaysBookings(
  userId: string,
  shopId: string,
  barberId?: string,
): Promise<DiaryBooking[]> {
  return asStaff(
    userId,
    (tx) => tx<DiaryBooking[]>`
      with today as (select (now() at time zone 'Europe/London')::date as day)
      select b.id, b.barber_id, b.starts_at, b.ends_at, b.status, b.name_on_booking,
             b.price_pence, s.name as service_name
      from app.bookings b
      join app.services s on s.id = b.service_id
      cross join today
      where b.shop_id = ${shopId}
        and b.starts_at >= (today.day::timestamp at time zone 'Europe/London')
        and b.starts_at < ((today.day + 1)::timestamp at time zone 'Europe/London')
        and b.status <> 'cancelled'
        ${barberId ? tx`and b.barber_id = ${barberId}` : tx``}
      order by b.starts_at`,
  );
}

export type Barber = { id: string; display_name: string };

/** Working barbers, plus any turned off who still have someone booked in today. */
export async function getTodaysBarbers(userId: string, shopId: string): Promise<Barber[]> {
  return asStaff(
    userId,
    (tx) => tx<Barber[]>`
      select id, display_name from app.barbers
      where shop_id = ${shopId} and (active or exists (
        select 1 from app.bookings b
        where b.barber_id = barbers.id and b.status <> 'cancelled'
          and (b.starts_at at time zone 'Europe/London')::date = (now() at time zone 'Europe/London')::date
      ))
      order by sort_order, display_name`,
  );
}
