import { z } from "zod";
import { formatSpan, WEEKDAYS, type DayHours } from "@/core/hours";
import { formatPence } from "@/core/money";
import { addDays, formatDate, formatTime, londonDate, londonInstant, minutesOf } from "@/core/time";
import { findAvailability, type DayOfSlots } from "@/services/availability";
import { findOwnBookings } from "@/services/proposals";
import { getShopFacts, listPublicServices } from "@/services/public-shop";
import { date, defineTool, id, rememberTimes, time } from "./tool";

const showWeek = (week: DayHours[]) => WEEKDAYS.map((name, index) => {
  const day = week.find((item) => item.weekday === index + 1);
  if (!day || day.work.length === 0) return `${name}: closed`;
  const breaks = day.breaks.length > 0 ? ` (break ${day.breaks.map(formatSpan).join(", ")})` : "";
  return `${name}: ${day.work.map(formatSpan).join(", ")}${breaks}`;
});

/** Open from when the first barber starts until the last one finishes. */
function shopWeek(barbers: { week: DayHours[] }[]): DayHours[] {
  return WEEKDAYS.flatMap((_, index) => {
    const spans = barbers.flatMap((barber) => barber.week.filter((day) => day.weekday === index + 1).flatMap((day) => day.work));
    return spans.length === 0 ? [] : [{
      weekday: index + 1, breaks: [],
      work: [{ start: Math.min(...spans.map((span) => span.start)), end: Math.max(...spans.map((span) => span.end)) }],
    }];
  });
}

export const getShopInfo = defineTool({
  name: "get_shop_info",
  description: "The shop's address, normal opening hours, barbers and their usual days, and booking rules. Hours here are the normal week. Holidays and days off only show up in check_availability.",
  input: z.object({}),
  async run(_, { shopId }) {
    const facts = await getShopFacts(shopId);
    return {
      name: facts.name,
      address: facts.address || "Not given. Offer to pass the client to the shop.",
      opening_hours: showWeek(shopWeek(facts.barbers)),
      barbers: facts.barbers.map((barber) => ({ barber: barber.name, barber_id: barber.id, usual_hours: showWeek(barber.week) })),
      rules: {
        payment: "Clients pay at the shop.",
        latest_booking: `At least ${facts.notice_minutes} minutes before the appointment.`,
        furthest_ahead: `${facts.window_days} days.`,
        latest_change: `Clients can move or cancel here until ${facts.cutoff_minutes} minutes before. After that, use handover_to_human.`,
      },
    };
  },
});

export const listServices = defineTool({
  name: "list_services",
  description: "Every service that can be booked, with each barber's price and length. The only source of prices.",
  input: z.object({}),
  async run(_, { shopId }) {
    const services = await listPublicServices(shopId);
    return {
      services: services.map((service) => ({
        service: service.name, service_id: service.id, description: service.description,
        barbers: service.barbers.map((barber) => ({
          barber: barber.name, barber_id: barber.id, price: formatPence(barber.pence), minutes: barber.minutes,
        })),
      })),
    };
  },
});

/** Grouped by barber and price, which is far shorter than one entry per time. */
function showDay({ date: day, slots }: DayOfSlots) {
  const groups = new Map<string, { barber: string; barber_id: string; price: string; times: string[] }>();
  for (const slot of slots) {
    const price = formatPence(slot.price_pence);
    const key = `${slot.barber_id} ${price}`;
    const group = groups.get(key) ?? { barber: slot.barber_name, barber_id: slot.barber_id, price, times: [] };
    group.times.push(formatTime(slot.starts_at));
    groups.set(key, group);
  }
  return { date: day, day: formatDate(londonInstant(day, 720)), free: [...groups.values()] };
}

const MOST_DAYS = 14;

export const checkAvailability = defineTool({
  name: "check_availability",
  description: "Real free start times for a service. The only source of availability. With any barber, each time is listed under one suggested barber, so to know a particular barber's times pass their barber_id. A day with nothing free may be closed or full. If the whole range has nothing, it also looks further ahead.",
  input: z.object({
    service_id: id("From list_services."),
    barber_id: id("From list_services. Null for any barber.").nullable(),
    from_date: date("First day to check, YYYY-MM-DD."),
    to_date: date("Last day to check, up to 14 days in all. The same as from_date for one day."),
    earliest_time: time("Only times from this, HH:MM. Null for no limit.").nullable(),
    latest_time: time("Only start times up to this, HH:MM. Null for no limit.").nullable(),
    moving_booking_id: id("When moving a booking, its id from find_my_bookings, so its own time counts as free. Otherwise null.").nullable(),
  }),
  async run(input, context) {
    const { shopId, now } = context;
    const own = input.moving_booking_id ? await findOwnBookings(context) : null;
    const moving = own?.find((booking) => booking.id === input.moving_booking_id
      && (input.barber_id ?? booking.barber_id) === booking.barber_id);
    const wanted = (day: DayOfSlots) => ({
      ...day,
      slots: day.slots.filter((slot) => {
        const minutes = minutesOf(formatTime(slot.starts_at));
        return (!input.earliest_time || minutes >= minutesOf(input.earliest_time))
          && (!input.latest_time || minutes <= minutesOf(input.latest_time));
      }),
    });
    const today = londonDate(now);
    if (input.to_date < today) return { error: `That is in the past. Today is ${today}.` };
    const from = input.from_date < today ? today : input.from_date;
    if (input.to_date < from) return { error: "to_date must not be before from_date." };
    const days = Math.min((Date.parse(input.to_date) - Date.parse(from)) / 86_400_000 + 1, MOST_DAYS);
    const query = { serviceId: input.service_id, barberId: moving?.barber_id ?? input.barber_id, moving };

    const result = await findAvailability(shopId, { ...query, from, days }, now);
    if (!result.ok) return { error: "That service isn't offered, or not by that barber. Use list_services for what is." };
    if (result.days.length === 0) return { error: "That is further ahead than the shop takes bookings. See get_shop_info." };
    const shown = result.days.map(wanted);
    if (shown.some((day) => day.slots.length > 0)) {
      rememberTimes(context, shown.flatMap((day) => day.slots));
      return { days: shown.map(showDay) };
    }

    const after = await findAvailability(shopId, { ...query, from: addDays(from, days), days: MOST_DAYS }, now);
    const next = after.ok ? after.days.map(wanted).filter((day) => day.slots.length > 0).slice(0, 2) : [];
    // The same days without the time limits, in case another time would do.
    const other = result.days.filter((day) => day.slots.length > 0).slice(0, 2);
    rememberTimes(context, [...other, ...next].flatMap((day) => day.slots));
    return {
      days: shown.map(showDay),
      note: "Nothing is free for what was asked.",
      other_times_on_those_days: other.map(showDay),
      next_days_with_times: next.map(showDay),
    };
  },
});
