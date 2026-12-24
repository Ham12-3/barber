import type { Metadata } from "next";
import Link from "next/link";
import { requireOwner } from "@/auth/session";
import { ActionForm, Field, SelectField } from "@/components/action-form";
import { PageHeading, Section } from "@/components/page-heading";
import { formatPence } from "@/core/money";
import { getClientRules, getShopSettings, getWhatsAppStatus } from "@/services/shop";
import { saveRules, saveShop } from "../actions";

export const metadata: Metadata = { title: "Shop details" };

const notice = [
  { value: 0, label: "Right up to the start" },
  { value: 30, label: "30 minutes before" },
  { value: 60, label: "1 hour before" },
  { value: 120, label: "2 hours before" },
  { value: 240, label: "4 hours before" },
  { value: 1440, label: "24 hours before" },
];
const noticeOptions = (current: number) => (notice.some((item) => item.value === current)
  ? notice : [...notice, { value: current, label: `${current} minutes before` }]);

const late = [1.25, 1.5, 2, 2.5, 3];
const lateOptions = (current: number) => [...new Set([...late, current])].sort((a, b) => a - b)
  .map((value) => ({ value, label: `${value} times their usual gap` }));

export default async function ShopPage() {
  const owner = await requireOwner();
  const [shop, rules, whatsapp] = await Promise.all([
    getShopSettings(owner), getClientRules(owner), getWhatsAppStatus(owner),
  ]);

  return (
    <main className="py-6">
      <PageHeading title="Shop details" back={{ href: "/settings", label: "Settings" }} />
      <ActionForm action={saveShop} submit="Save details">
        <Field name="name" label="Shop name" defaultValue={shop.name} required maxLength={120} />
        <Field name="address" label="Address" defaultValue={shop.address} maxLength={300} autoComplete="street-address" />
        <SelectField name="booking_notice_minutes" label="Latest someone can book" options={noticeOptions(shop.booking_notice_minutes)} defaultValue={shop.booking_notice_minutes} />
        <Field
          name="booking_window_days" label="How many days ahead people can book" inputMode="numeric"
          defaultValue={shop.booking_window_days} required
        />
      </ActionForm>
      <Section title="Clients">
        <ActionForm action={saveRules} submit="Save client settings">
          <SelectField
            name="cancel_cutoff_minutes" label="Latest a client can move or cancel online"
            options={noticeOptions(rules.cancel_cutoff_minutes)} defaultValue={rules.cancel_cutoff_minutes}
          />
          <SelectField
            name="overdue_multiplier" label="When a regular counts as overdue"
            options={lateOptions(rules.overdue_multiplier)} defaultValue={rules.overdue_multiplier}
          />
        </ActionForm>
      </Section>
      <Section title="WhatsApp">
        {whatsapp.number ? (
          <p>
            Clients can message <a href={`https://wa.me/${whatsapp.number.slice(1)}`} className="font-medium text-primary underline underline-offset-4">{whatsapp.number}</a>.
            Messages stop at {formatPence(whatsapp.cap_pence)} a month.
          </p>
        ) : <p className="text-muted-foreground">No number is connected. Everything else works without one.</p>}
      </Section>
      <p className="mt-8 text-sm text-muted-foreground">
        Clients book at <Link href={`/s/${shop.slug}`} className="font-medium text-primary underline underline-offset-4">/s/{shop.slug}</Link>.
      </p>
    </main>
  );
}
