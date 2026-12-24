import "server-only";
import { asStaff } from "@/db/context";
import { auditStaff } from "./audit";

/** Who is asking, and for which shop. Always taken from the verified login. */
export type StaffScope = { user_id: string; shop_id: string };

export type ShopSettings = {
  slug: string;
  name: string;
  address: string;
  booking_notice_minutes: number;
  booking_window_days: number;
};
export type WhatsAppStatus = { number: string | null; cap_pence: number };

/** Which number is connected. We set it up, because it decides who sees a message. */
export async function getWhatsAppStatus(staff: StaffScope): Promise<WhatsAppStatus> {
  const [row] = await asStaff(staff.user_id, (tx) => tx<WhatsAppStatus[]>`
    select s.whatsapp_cap_pence as cap_pence, (
      select display_number from app.whatsapp_numbers w where w.shop_id = s.id) as number
    from app.shops s where s.id = ${staff.shop_id}`);
  if (!row) throw new Error("The signed-in person's shop is missing");
  return row;
}

export async function getShopSettings(staff: StaffScope): Promise<ShopSettings> {
  const [shop] = await asStaff(
    staff.user_id,
    (tx) => tx<ShopSettings[]>`
      select slug, name, address, booking_notice_minutes, booking_window_days
      from app.shops where id = ${staff.shop_id}`,
  );
  if (!shop) throw new Error("The signed-in person's shop is missing");
  return shop;
}

export async function updateShopSettings(staff: StaffScope, input: Omit<ShopSettings, "slug">) {
  await asStaff(staff.user_id, async (tx) => {
    const changed = await tx`
      update app.shops set
        name = ${input.name},
        address = ${input.address},
        booking_notice_minutes = ${input.booking_notice_minutes},
        booking_window_days = ${input.booking_window_days}
      where id = ${staff.shop_id} returning id`;
    // The database lets owners change their own shop and nobody else.
    if (changed.length === 0) throw new Error("Not allowed to change this shop");
    await auditStaff(tx, { shopId: staff.shop_id, userId: staff.user_id, action: "shop.updated" });
  });
}

export type ClientRules = {
  /** How close to the appointment a client may still move or cancel. */
  cancel_cutoff_minutes: number;
  /** How many times their usual gap before a regular counts as overdue. */
  overdue_multiplier: number;
};

export async function getClientRules(staff: StaffScope): Promise<ClientRules> {
  const [rules] = await asStaff(staff.user_id, (tx) => tx<ClientRules[]>`
    select cancel_cutoff_minutes, overdue_multiplier::float8 as overdue_multiplier
    from app.shops where id = ${staff.shop_id}`);
  if (!rules) throw new Error("The signed-in person's shop is missing");
  return rules;
}

export async function updateClientRules(staff: StaffScope, input: ClientRules) {
  await asStaff(staff.user_id, async (tx) => {
    const changed = await tx`
      update app.shops set
        cancel_cutoff_minutes = ${input.cancel_cutoff_minutes}, overdue_multiplier = ${input.overdue_multiplier}
      where id = ${staff.shop_id} returning id`;
    if (changed.length === 0) throw new Error("Not allowed to change this shop");
    await auditStaff(tx, { shopId: staff.shop_id, userId: staff.user_id, action: "shop.rules_updated" });
  });
}
