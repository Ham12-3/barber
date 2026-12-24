import type { Metadata } from "next";
import Link from "next/link";
import { requireOwner } from "@/auth/session";
import { ActionForm, Field, SelectField } from "@/components/action-form";
import { PageHeading } from "@/components/page-heading";
import { getShopSettings } from "@/services/shop";
import { saveShop } from "../actions";

export const metadata: Metadata = { title: "Shop details" };

const notice = [
  { value: 0, label: "Right up to the start" },
  { value: 30, label: "30 minutes before" },
  { value: 60, label: "1 hour before" },
  { value: 120, label: "2 hours before" },
  { value: 240, label: "4 hours before" },
  { value: 1440, label: "24 hours before" },
];

export default async function ShopPage() {
  const shop = await getShopSettings(await requireOwner());
  const current = shop.booking_notice_minutes;
  const options = notice.some((item) => item.value === current)
    ? notice : [...notice, { value: current, label: `${current} minutes before` }];

  return (
    <main className="py-6">
      <PageHeading title="Shop details" back={{ href: "/settings", label: "Settings" }} />
      <ActionForm action={saveShop} submit="Save details">
        <Field name="name" label="Shop name" defaultValue={shop.name} required maxLength={120} />
        <Field name="address" label="Address" defaultValue={shop.address} maxLength={300} autoComplete="street-address" />
        <SelectField name="booking_notice_minutes" label="Latest someone can book" options={options} defaultValue={current} />
        <Field
          name="booking_window_days" label="How many days ahead people can book" inputMode="numeric"
          defaultValue={shop.booking_window_days} required
        />
      </ActionForm>
      <p className="mt-8 text-sm text-muted-foreground">
        Clients book at <Link href={`/s/${shop.slug}`} className="font-medium text-primary underline underline-offset-4">/s/{shop.slug}</Link>.
      </p>
    </main>
  );
}
