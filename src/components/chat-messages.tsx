import type { ReactNode } from "react";
import type { Appointment, Card } from "@/core/chat";
import { formatPence } from "@/core/money";
import { formatDate, formatTime } from "@/core/time";
import { Details } from "./details";

/** One message. "mine" is whoever is looking at the screen. */
export function Bubble({ mine, from, children }: { mine: boolean; from?: string; children: ReactNode }) {
  return (
    <div className={`flex max-w-[85%] flex-col gap-1 ${mine ? "items-end self-end" : "items-start self-start"}`}>
      {from && <p className="px-1 text-sm text-muted-foreground">{from}</p>}
      <p className={`rounded-2xl px-4 py-2.5 wrap-anywhere whitespace-pre-line ${mine
        ? "rounded-br-sm bg-primary text-primary-foreground" : "rounded-bl-sm border bg-card"}`}
      >
        {children}
      </p>
    </div>
  );
}

/** Something that happened, such as a person joining. */
export const Event = ({ children }: { children: ReactNode }) => (
  <p className="mx-auto max-w-[90%] text-center text-sm text-muted-foreground">{children}</p>
);

const when = (item: Appointment) => {
  const at = new Date(item.starts_at);
  return `${formatDate(at)}, ${formatTime(at)}`;
};

const titles = {
  proposal: { book: "Book this?", move: "Move your booking?", cancel: "Cancel this booking?" },
  done: { book: "You're booked in", move: "Your booking is moved", cancel: "Your booking is cancelled" },
};

/** The exact details of a booking, taken from the database. */
export function AppointmentCard({ card, children }: {
  card: Extract<Card, { kind: "proposal" | "done" }>; children?: ReactNode;
}) {
  const { appointment } = card;
  const was = card.kind === "proposal" ? card.was : null;
  const name = card.kind === "proposal" ? card.name : null;
  return (
    <section aria-label={titles[card.kind][card.action]} className="w-full self-start">
      <p className="mb-2 font-semibold">{titles[card.kind][card.action]}</p>
      <Details rows={[
        ["Service", appointment.service],
        ["Barber", appointment.barber],
        ...(was ? [["Now", when(was)] satisfies [string, string]] : []),
        [was ? "New time" : "When", when(appointment)],
        ["Price", formatPence(appointment.price_pence)],
        ...(name ? [["Name", name] satisfies [string, string]] : []),
      ]} />
      {children && <div className="mt-3">{children}</div>}
    </section>
  );
}
