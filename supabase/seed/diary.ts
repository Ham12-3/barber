import { barbers, clients, hoursFor, minutesOf, services, type ServiceKey } from "./shop";

/**
 * Works out six months of bookings. It has no database access and always gives
 * the same answer for the same date, which makes problems easy to repeat.
 */

export type SeedBooking = {
  client: number | null; // position in the clients list, or null for a walk-in
  barber: string;
  service: ServiceKey;
  date: string; // local London date
  start: number; // minutes after local midnight
  minutes: number;
  pence: number;
  status: "confirmed" | "completed" | "no_show" | "cancelled";
};

export const HISTORY_DAYS = 183;

export function buildDiary(
  today: string,
  nowMinutes: number,
  isClosed: (barber: string, date: string) => boolean,
): SeedBooking[] {
  const random = seededRandom(20261224);
  const between = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));
  const taken = new Map<string, [number, number][]>();
  const bookings: SeedBooking[] = [];
  const firstDay = addDays(today, -HISTORY_DAYS);

  function offers(barberKey: string, service: ServiceKey) {
    return !barbers.find((barber) => barber.key === barberKey)?.notOffered.includes(service);
  }

  function pickService(barberKey: string): ServiceKey {
    const choices = services.filter((service) => offers(barberKey, service.key));
    let roll = random() * choices.reduce((sum, service) => sum + service.weight, 0);
    for (const service of choices) if ((roll -= service.weight) < 0) return service.key;
    return "haircut";
  }

  function findStart(barberKey: string, date: string, minutes: number, from: number): number | null {
    const barber = barbers.find((item) => item.key === barberKey);
    if (!barber || barber.daysOff.includes(weekdayOf(date)) || isClosed(barberKey, date)) return null;
    const hours = hoursFor(weekdayOf(date));
    const [open, close] = [minutesOf(hours.open), minutesOf(hours.close)];
    const busy = [
      [minutesOf(hours.breakStart), minutesOf(hours.breakEnd)] as [number, number],
      ...(taken.get(`${barberKey} ${date}`) ?? []),
    ];
    const starts: number[] = [];
    for (let start = open; start + minutes <= close; start += 15) {
      if (busy.every(([a, b]) => start + minutes <= a || start >= b)) starts.push(start);
    }
    // The free time closest to the one asked for.
    return starts.sort((a, b) => Math.abs(a - from) - Math.abs(b - from))[0] ?? null;
  }

  function book(
    client: number | null,
    barber: string,
    service: ServiceKey,
    date: string,
    status?: SeedBooking["status"],
    from = between(minutesOf("09:00"), minutesOf("17:00")),
  ): boolean {
    const details = services.find((item) => item.key === service);
    if (!details) return false;
    const start = findStart(barber, date, details.minutes, from);
    if (start === null) return false;
    const finished = date < today || (date === today && start + details.minutes <= nowMinutes);
    if (client === null && !finished) return false; // nobody can walk in tomorrow
    const finalStatus = status ?? (finished ? "completed" : "confirmed");
    if (finalStatus !== "cancelled") {
      const key = `${barber} ${date}`;
      taken.set(key, [...(taken.get(key) ?? []), [start, start + details.minutes]]);
    }
    const override = barbers.find((item) => item.key === barber)?.priceOverrides[service];
    bookings.push({
      client, barber, service, date, start,
      minutes: details.minutes,
      pence: override ?? details.pence,
      status: finalStatus,
    });
    return true;
  }

  /** Tries the date, then the days around it, with the client's own barber. */
  function bookNear(
    client: number, barber: string, service: ServiceKey, date: string, status?: SeedBooking["status"],
  ): boolean {
    const mustBePast = date < today;
    for (const shift of [0, 1, -1, 2, -2, 3, -3, 4, -4]) {
      const candidate = addDays(date, shift);
      if (mustBePast !== candidate < today) continue;
      if (candidate < firstDay) continue;
      if (book(client, barber, service, candidate, status)) return true;
    }
    return false;
  }

  let bookedForToday = 0;
  clients.forEach(({ kind }, client) => {
    const barber = barbers[client % barbers.length]?.key ?? "marcus";
    const service = pickService(barber);
    const gap = kind === "overdue" || kind === "overdue-but-booked" ? between(14, 24) : between(14, 32);

    if (kind === "new") {
      bookNear(client, barber, service, addDays(today, -between(3, 25)));
      if (client % 2 === 0) bookNear(client, barber, service, addDays(today, between(5, 18)));
      return;
    }

    const isOverdue = kind !== "regular";
    const sinceLast = isOverdue
      ? Math.ceil(gap * (1.9 + random() * 0.7))
      : Math.max(2, Math.round(gap * (0.3 + random() * 0.6)));

    let date = addDays(today, -sinceLast);
    for (let visit = 0; date >= firstDay; visit += 1) {
      const missed = !isOverdue && visit > 1 && random() < 0.07;
      bookNear(client, barber, service, date, missed ? "no_show" : undefined);
      if (random() < 0.06) bookNear(client, barber, service, addDays(date, -5), "cancelled");
      date = addDays(date, -Math.round(gap * (0.9 + random() * 0.2)));
    }

    if (kind === "overdue-but-booked") bookNear(client, barber, service, addDays(today, between(3, 12)));
    if (kind === "regular") {
      const wantsToday = bookedForToday < 9;
      const chair = [barber, ...barbers.map((item) => item.key)].find(
        (key) => offers(key, service) && findStart(key, today, 45, 720) !== null,
      );
      if (wantsToday && chair && book(client, chair, service, today)) bookedForToday += 1;
      else if (random() < 0.6) bookNear(client, barber, service, addDays(today, between(1, 21)));
    }
  });

  // Walk-ins fill out the rest of each past day.
  for (let date = firstDay; date <= today; date = addDays(date, 1)) {
    for (const barber of barbers) {
      for (let count = between(4, 9); count > 0; count -= 1) {
        book(null, barber.key, pickService(barber.key), date);
      }
    }
  }
  return bookings;
}

export function addDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
}

function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}
