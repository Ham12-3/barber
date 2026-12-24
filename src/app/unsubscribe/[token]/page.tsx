import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { PageHeading } from "@/components/page-heading";
import { findUnsubscribe } from "@/services/consent";
import { stop } from "./actions";

export const metadata: Metadata = {
  title: { absolute: "Offers and reminders" }, robots: { index: false, follow: false }, referrer: "no-referrer",
};

/** Opening this changes nothing, because email scanners open links. */
export default async function UnsubscribePage({ params }: PageProps<"/unsubscribe/[token]">) {
  const { token } = await params;
  const found = await findUnsubscribe(token);
  if (!found) notFound();
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-8">
      {found.on ? (
        <>
          <PageHeading title="Stop offers and reminders?">
            {found.shop_name} will stop straight away. You&apos;ll still get emails about bookings you make.
          </PageHeading>
          <ActionForm action={stop.bind(null, token)} submit="Stop these emails" large />
        </>
      ) : (
        <PageHeading title="Offers and reminders are off">
          {found.shop_name} won&apos;t send you any more. You&apos;ll still get emails about bookings you make.
        </PageHeading>
      )}
    </main>
  );
}
