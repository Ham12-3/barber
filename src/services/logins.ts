import "server-only";
import { authAdmin } from "@/auth/admin";
import { asStaff } from "@/db/context";
import { auditStaff } from "./audit";
import type { Result } from "./result";
import type { StaffScope } from "./shop";

type InviteProblem = "not_found" | "has_login" | "email_in_use" | "too_many" | "unavailable";

/**
 * Emails a barber a link to choose a password. Asking again sends a new link.
 * Supabase Auth sends the email, not our messaging adapter, because it holds
 * the one-time token.
 */
export async function inviteBarber(staff: StaffScope, barberId: string, email: string): Promise<Result<object, InviteProblem>> {
  const current = await asStaff(staff.user_id, async (tx) => {
    // Owners only: for a barber this function returns nothing, and the add below fails.
    const [row] = await tx<{ email: string | null; accepted: boolean | null }[]>`
      select l.email, l.accepted from app.barbers b left join app.barber_logins() l on l.barber_id = b.id
      where b.id = ${barberId} and b.shop_id = ${staff.shop_id}
        and b.shop_id in (select shop_id from app.shop_members where user_id = ${staff.user_id} and role = 'owner')`;
    return row ?? null;
  });
  if (!current) return { ok: false, error: "not_found" };
  if (current.email && (current.accepted || current.email !== email)) return { ok: false, error: "has_login" };

  const { data, error } = await authAdmin().inviteUserByEmail(email);
  if (error) {
    if (error.code === "email_exists") return { ok: false, error: "email_in_use" };
    if (error.status === 429) return { ok: false, error: "too_many" };
    console.error("Invitation failed", { code: error.code, status: error.status });
    return { ok: false, error: "unavailable" };
  }

  return asStaff(staff.user_id, async (tx) => {
    const [row] = await tx<{ added: boolean }[]>`select app.add_barber_login(${barberId}, ${data.user.id}) as added`;
    if (!row?.added) return { ok: false, error: "email_in_use" };
    await auditStaff(tx, {
      shopId: staff.shop_id, userId: staff.user_id, action: "barber.login_invited",
      target: { type: "barber", id: barberId },
    });
    return { ok: true };
  });
}

/** Access ends as soon as this commits, even on devices still signed in. */
export async function removeBarberLogin(staff: StaffScope, barberId: string): Promise<Result<object, "not_found">> {
  const removed = await asStaff(staff.user_id, async (tx) => {
    const [row] = await tx<{ login: string | null }[]>`select app.remove_barber_login(${barberId}) as login`;
    if (!row?.login) return null;
    await auditStaff(tx, {
      shopId: staff.shop_id, userId: staff.user_id, action: "barber.login_removed",
      target: { type: "barber", id: barberId },
    });
    return row.login;
  });
  if (!removed) return { ok: false, error: "not_found" };

  // A login belongs to one shop, so nothing else uses it. Keeping the email
  // would be holding personal data for no reason.
  const { error } = await authAdmin().deleteUser(removed);
  if (error) console.error("Removed login was not deleted", { code: error.code, status: error.status });
  return { ok: true };
}
