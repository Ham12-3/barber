import "server-only";
import type { TransactionSql } from "postgres";
import { isClash, ownDiary } from "@/calendar/own-diary";
import type { Slot } from "@/core/availability";
import { londonDate } from "@/core/time";
import { asVisitor, beforeShop } from "@/db/context";
import { availabilityIn, findAvailability } from "./availability";
import { allowAttempt } from "./rate-limit";
import type { Result } from "./result";
import { hashToken, keyedHash } from "./secrets";

/** Bookings made by clients themselves. Staff bookings are in staff-bookings.ts. */

const MOST_UPCOMING = 3;
const LINK_DAYS_AFTER = 7;
/** Generous, because a whole shop or phone network can share one address. */
const HOURLY_PER_ADDRESS = 20;
const HOURLY_PER_EMAIL = 6;

export type OnlineBooking = {
  serviceId: string;
  barberId: string;
  startsAt: Date;
  /** What the client was shown. Used only to refuse if it has changed. */
  shownPence: number;
  name: string;
  /** Trimmed and in lower case. */
  email: string;
  /** The exact marketing wording, if the box was ticked. */
  marketingWording: string | null;
  /** Made up by the form, so pressing the button twice books once. */
  formKey: string;
  /** The visitor's network address, for rate limits. Never stored as it is. */
  address: string;
  /** Set when the AI took the booking, so the result can be traced to the chat. */
  chat?: { conversationId: string; proposalId: string };
};

type Problem =
  /** Too many attempts, or too many upcoming bookings. Never say which. */
  | { ok: false; error: "refused" }
  | { ok: false; error: "not_offered" }
  | { ok: false; error: "price_changed"; pence: number }
  | { ok: false; error: "slot_taken"; next: Slot[] };

export async function bookOnline(
  shopId: string, input: OnlineBooking, now: Date,
): Promise<{ ok: true; token: string } | Problem> {
  const allowed = await allowAttempt(shopId, [
    { purpose: "book-address", who: input.address, most: HOURLY_PER_ADDRESS },
    { purpose: "book-email", who: input.email, most: HOURLY_PER_EMAIL },
  ], 60, now);
  if (!allowed) return { ok: false, error: "refused" };

  // The same form sent twice gives the same key and link. Changing anything
  // about the appointment makes it a different request.
  const token = bookingToken(shopId, input);
  const requestKey = asUuid(keyedHash("booking-request", ...requestDetails(shopId, input)));

  let result: Result<object, "refused" | "not_offered" | "slot_taken"> | Extract<Problem, { error: "price_changed" }>;
  try {
    result = await asVisitor(shopId, (tx) => book(tx, shopId, input, { token, requestKey }, now));
  } catch (error) {
    if (!isClash(error)) throw error;
    result = { ok: false, error: "slot_taken" };
  }
  if (result.ok) return { ok: true, token };
  if (result.error === "slot_taken") {
    return { ok: false, error: "slot_taken", next: await nextFree(shopId, input, now) };
  }
  return result.error === "price_changed" ? result : { ok: false, error: result.error };
}

type RequestDetails = Pick<OnlineBooking, "formKey" | "serviceId" | "barberId" | "startsAt" | "email">;

const requestDetails = (shopId: string, input: RequestDetails) =>
  [shopId, input.formKey, input.serviceId, input.barberId, input.startsAt.toISOString(), input.email];

/** The secret part of a booking's link. Worked out again when needed, never stored. */
export const bookingToken = (shopId: string, input: RequestDetails) =>
  keyedHash("booking-link", ...requestDetails(shopId, input)).toString("base64url");

async function book(
  tx: TransactionSql, shopId: string, input: OnlineBooking,
  { token, requestKey }: { token: string; requestKey: string }, now: Date,
) {
  // One booking at a time for each email, so the limit below cannot be raced.
  // Every booking locks the email first and the barber second.
  await tx`select pg_advisory_xact_lock(hashtextextended(${`${shopId}:${input.email}`}, 0))`;
  const [repeat] = await tx`select 1 from app.bookings where request_key = ${requestKey}`;
  if (repeat) return { ok: true } as const;

  const [barber] = await tx`select 1 from app.barbers where id = ${input.barberId} for update`;
  if (!barber) return { ok: false, error: "not_offered" } as const;

  const free = await availabilityIn(tx, {
    serviceId: input.serviceId, barberId: input.barberId, from: londonDate(input.startsAt), days: 1,
  }, now);
  if (!free.ok) return free;
  const slot = free.days.flatMap((day) => day.slots)
    .find((item) => item.starts_at.getTime() === input.startsAt.getTime());
  if (!slot) return { ok: false, error: "slot_taken" } as const;
  if (slot.price_pence !== input.shownPence) {
    return { ok: false, error: "price_changed", pence: slot.price_pence } as const;
  }

  // An existing client's record is left exactly as it is, and the visitor is
  // told nothing about it. Nobody has proved they own the address.
  const [added] = await tx<{ id: string }[]>`
    insert into app.clients (shop_id, name, email) values (${shopId}, ${input.name}, ${input.email})
    on conflict (shop_id, email) do nothing returning id`;
  const [client] = added ? [added] : await tx<{ id: string }[]>`
    select id from app.clients where email = ${input.email}`;
  if (!client) throw new Error("The client was not saved");
  const [upcoming] = await tx<{ count: number }[]>`
    select count(*)::integer as count from app.bookings
    where client_id = ${client.id} and status = 'confirmed' and ends_at > ${now}`;
  if ((upcoming?.count ?? 0) >= MOST_UPCOMING) return { ok: false, error: "refused" } as const;

  if (added && input.marketingWording) {
    await tx`
      insert into app.consent_records (shop_id, client_id, purpose, granted, wording, source)
      values (${shopId}, ${client.id}, 'marketing_email', true, ${input.marketingWording}, 'booking_form')`;
  }
  const bookingId = await ownDiary(tx).add({
    shop_id: shopId, barber_id: slot.barber_id, service_id: input.serviceId, client_id: client.id,
    starts_at: slot.starts_at, ends_at: slot.ends_at, price_pence: slot.price_pence,
    name_on_booking: input.name,
    ...(input.chat
      ? { source: "ai", credited_to: "ai", conversation_id: input.chat.conversationId } as const
      : { source: "form" } as const),
    marketing_requested: input.marketingWording !== null, request_key: requestKey,
  });
  await tx`
    insert into app.booking_links (shop_id, booking_id, token_hash, expires_at)
    values (${shopId}, ${bookingId}, ${hashToken(token)},
            ${slot.ends_at}::timestamptz + make_interval(days => ${LINK_DAYS_AFTER}))`;
  await tx`
    insert into app.audit_log (shop_id, actor_type, action, target_type, target_id)
    values (${shopId}, ${input.chat ? "ai" : "client"}, 'booking.created', 'booking', ${bookingId})`;
  if (input.chat) {
    await tx`update app.booking_proposals set used_at = ${now} where id = ${input.chat.proposalId}`;
  }
  return { ok: true } as const;
}

/** The next 3 free times for the same service and barber, from the time wanted. */
export async function nextFree(
  shopId: string, wanted: { serviceId: string; barberId: string | null; startsAt: Date }, now: Date,
): Promise<Slot[]> {
  const result = await findAvailability(shopId, {
    serviceId: wanted.serviceId, barberId: wanted.barberId, from: londonDate(wanted.startsAt), days: 14,
  }, now);
  if (!result.ok) return [];
  return result.days.flatMap((day) => day.slots)
    .filter((slot) => slot.starts_at >= wanted.startsAt).slice(0, 3);
}

function asUuid(hash: Buffer): string {
  const hex = hash.toString("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), `8${hex.slice(13, 16)}`, `8${hex.slice(17, 20)}`, hex.slice(20, 32)].join("-");
}

export type LinkedBooking = {
  shop_name: string;
  shop_slug: string;
  shop_address: string;
  service_name: string;
  barber_name: string;
  name_on_booking: string;
  starts_at: Date;
  ends_at: Date;
  price_pence: number;
  status: "confirmed" | "completed" | "no_show" | "cancelled";
};

/** The one booking a private link opens, or null if the link is wrong or old. */
export async function findBookingByLink(token: string): Promise<LinkedBooking | null> {
  const hash = hashToken(token);
  const [found] = await beforeShop((tx) => tx<{ id: string | null }[]>`
    select app.shop_id_for_booking_link(${hash}) as id`);
  if (!found?.id) return null;
  const [booking] = await asVisitor(found.id, (tx) => tx<LinkedBooking[]>`
    select shop.name as shop_name, shop.slug as shop_slug, shop.address as shop_address,
           s.name as service_name, br.display_name as barber_name,
           b.name_on_booking, b.starts_at, b.ends_at, b.price_pence, b.status
    from app.booking_links l
    join app.bookings b on b.id = l.booking_id
    join app.shops shop on shop.id = b.shop_id
    join app.services s on s.id = b.service_id
    join app.barbers br on br.id = b.barber_id
    where l.token_hash = ${hash} and l.expires_at > now()`);
  return booking ?? null;
}
