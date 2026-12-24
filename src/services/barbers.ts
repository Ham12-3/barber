import "server-only";
import { ownDiary } from "@/calendar/own-diary";
import type { DayHours } from "@/core/hours";
import { asStaff } from "@/db/context";
import { auditStaff } from "./audit";
import { readWeeks } from "./hours";
import type { Result } from "./result";
import type { StaffScope } from "./shop";

export type BarberSummary = {
  id: string;
  display_name: string;
  active: boolean;
  service_count: number;
  days_worked: number;
  login: { email: string; accepted: boolean } | null;
};

export type OfferedService = {
  service_id: string;
  name: string;
  standard_pence: number;
  standard_minutes: number;
  offered: boolean;
  /** Empty means "same as the service". */
  price_pence: number | null;
  duration_minutes: number | null;
};

export async function listBarbers(staff: StaffScope): Promise<BarberSummary[]> {
  return asStaff(
    staff.user_id,
    (tx) => tx<BarberSummary[]>`
      select b.id, b.display_name, b.active,
             (select count(*)::integer from app.barber_services bs join app.services s on s.id = bs.service_id
              where bs.barber_id = b.id and s.active) as service_count,
             (select count(distinct weekday)::integer from app.working_hours h
              where h.barber_id = b.id and h.kind = 'work') as days_worked,
             case when l.email is not null
               then json_build_object('email', l.email, 'accepted', l.accepted) end as login
      from app.barbers b
      left join app.barber_logins() l on l.barber_id = b.id
      where b.shop_id = ${staff.shop_id}
      order by b.active desc, b.sort_order, b.display_name`,
  );
}

export type BarberDetails = BarberSummary & { services: OfferedService[]; week: DayHours[] };

export async function getBarber(staff: StaffScope, barberId: string): Promise<BarberDetails | null> {
  const summary = (await listBarbers(staff)).find((barber) => barber.id === barberId);
  if (!summary) return null;
  return asStaff(staff.user_id, async (tx) => {
    const services = await tx<OfferedService[]>`
      select s.id as service_id, s.name, s.price_pence as standard_pence, s.duration_minutes as standard_minutes,
             bs.id is not null as offered, bs.price_pence, bs.duration_minutes
      from app.services s
      left join app.barber_services bs on bs.service_id = s.id and bs.barber_id = ${barberId}
      where s.shop_id = ${staff.shop_id} and s.active
      order by s.sort_order, s.name`;
    const weeks = await readWeeks(tx, [barberId]);
    return { ...summary, services: [...services], week: weeks.get(barberId) ?? [] };
  });
}

/** Adds a barber who offers every service but has no hours yet, so nobody can book them. */
export async function addBarber(
  staff: StaffScope,
  name: string,
): Promise<Result<{ id: string }, "name_taken">> {
  return asStaff(staff.user_id, async (tx) => {
    const [twin] = await tx`
      select 1 from app.barbers
      where shop_id = ${staff.shop_id} and active and lower(display_name) = lower(${name})`;
    if (twin) return { ok: false, error: "name_taken" };

    const [barber] = await tx<{ id: string }[]>`
      insert into app.barbers (shop_id, display_name, sort_order)
      select ${staff.shop_id}, ${name}, coalesce(max(sort_order) + 1, 0)
      from app.barbers where shop_id = ${staff.shop_id}
      returning id`;
    if (!barber) throw new Error("The new barber was not saved");
    await tx`
      insert into app.barber_services (shop_id, barber_id, service_id)
      select shop_id, ${barber.id}, id from app.services where shop_id = ${staff.shop_id} and active`;
    // Days the shop is already due to be closed apply to the new barber too.
    await tx`
      insert into app.time_off (shop_id, barber_id, starts_at, ends_at, reason, group_id)
      select distinct on (group_id) shop_id, ${barber.id}::uuid, starts_at, ends_at, reason, group_id
      from app.time_off
      where shop_id = ${staff.shop_id} and group_id is not null and ends_at > now()
      order by group_id`;
    await auditStaff(tx, {
      shopId: staff.shop_id, userId: staff.user_id, action: "barber.created",
      target: { type: "barber", id: barber.id },
    });
    return { ok: true, id: barber.id };
  });
}

/** Turning a barber off stops new bookings. The ones already made stay in the diary. */
export async function updateBarber(
  staff: StaffScope,
  barberId: string,
  input: { display_name: string; active: boolean },
  now: Date,
): Promise<Result<{ upcoming: number }, "not_found" | "name_taken">> {
  return asStaff(staff.user_id, async (tx) => {
    const [twin] = await tx`
      select 1 from app.barbers
      where shop_id = ${staff.shop_id} and active and id <> ${barberId}
        and lower(display_name) = lower(${input.display_name})`;
    if (twin && input.active) return { ok: false, error: "name_taken" };
    const changed = await tx`
      update app.barbers set ${tx(input, "display_name", "active")}
      where id = ${barberId} and shop_id = ${staff.shop_id} returning id`;
    if (changed.length === 0) return { ok: false, error: "not_found" };
    await auditStaff(tx, {
      shopId: staff.shop_id, userId: staff.user_id, action: "barber.updated",
      target: { type: "barber", id: barberId },
    });
    return { ok: true, upcoming: (await ownDiary(tx).bookingsBetween([barberId], now)).length };
  });
}

export async function saveBarberServices(
  staff: StaffScope,
  barberId: string,
  offered: { service_id: string; price_pence: number | null; duration_minutes: number | null }[],
): Promise<Result<object, "not_found">> {
  return asStaff(staff.user_id, async (tx) => {
    const [barber] = await tx`
      select 1 from app.barbers where id = ${barberId} and shop_id = ${staff.shop_id} for update`;
    const ids = offered.map((item) => item.service_id);
    const known = ids.length === 0 ? [] : await tx`
      select 1 from app.services where shop_id = ${staff.shop_id} and active and id in ${tx(ids)}`;
    if (!barber || known.length !== new Set(ids).size) return { ok: false, error: "not_found" };

    // Hidden services are not on the form, so what they were set to is kept.
    await tx`
      delete from app.barber_services bs using app.services s
      where s.id = bs.service_id and s.active and bs.barber_id = ${barberId}`;
    if (offered.length > 0) {
      await tx`insert into app.barber_services ${tx(
        offered.map((item) => ({ ...item, shop_id: staff.shop_id, barber_id: barberId })),
        "shop_id", "barber_id", "service_id", "price_pence", "duration_minutes",
      )}`;
    }
    await auditStaff(tx, {
      shopId: staff.shop_id, userId: staff.user_id, action: "barber.services_updated",
      target: { type: "barber", id: barberId },
    });
    return { ok: true };
  });
}
