import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm } from "@/components/action-form";
import { Details } from "@/components/details";
import { KeepFresh } from "@/components/keep-fresh";
import { Notice } from "@/components/notice";
import { PageHeading } from "@/components/page-heading";
import { Button } from "@/components/ui/button";
import { formatPence } from "@/core/money";
import { formatDate, formatDuration, formatTime } from "@/core/time";
import { findOffer } from "@/services/offers";
import { refuseOffer, takeOffer } from "./actions";

export const metadata: Metadata = {
  title: { absolute: "A time has opened" }, robots: { index: false, follow: false }, referrer: "no-referrer",
};

/** Opening it takes nothing, because email scanners open links. */
export default async function OfferPage({ params }: PageProps<"/offer/[token]">) {
  const { token } = await params;
  const offer = await findOffer(token, new Date());
  if (!offer) notFound();
  const open = offer.state === "open";
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-8">
      {open && <KeepFresh seconds={30} />}
      <PageHeading title={open ? "A time has opened" : offer.state === "claimed" ? "You took this time" : "This offer has ended"}>
        {offer.shop_name}
      </PageHeading>
      {open && <Notice strong>Held for you until {formatTime(offer.expires_at)}. Then it goes to the next person.</Notice>}
      {offer.state === "gone" ? (
        <>
          <Notice>It has run out, or you turned it down. If you&apos;re still on the waitlist, we&apos;ll email you when another time opens.</Notice>
          <Button asChild size="lg" className="mt-6 w-full"><Link href={`/s/${offer.shop_slug}`}>See other times</Link></Button>
        </>
      ) : (
        <Details rows={[
          ["When", `${formatDate(offer.starts_at)}, ${formatTime(offer.starts_at)}`],
          ["Service", offer.service],
          ["Barber", offer.barber],
          ["Length", formatDuration(offer.starts_at, offer.ends_at)],
          ["Price", formatPence(offer.price_pence)],
          ...(offer.shop_address ? [["Where", offer.shop_address] satisfies [string, string]] : []),
        ]} />
      )}
      {open && (
        <div className="mt-8 flex flex-col gap-4">
          <ActionForm action={takeOffer.bind(null, token)} submit={`Book ${formatTime(offer.starts_at)}`} large />
          <ActionForm action={refuseOffer.bind(null, token)} submit="No thanks" variant="outline" large />
          <p className="text-sm text-muted-foreground">
            You pay at the shop. If you say no, you stay on the waitlist.
          </p>
        </div>
      )}
      {offer.state === "claimed" && <p className="mt-6">Your confirmation email has the link to see, move or cancel it.</p>}
    </main>
  );
}
