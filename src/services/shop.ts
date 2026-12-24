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
