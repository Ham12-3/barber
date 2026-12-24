import { formatPence } from "./money";
import { formatDate, formatDuration, formatTime } from "./time";
import { formatWanted, type Wanted } from "./waitlist";

/**
 * The wording of emails to clients. Plain text, and never anything a visitor
 * typed, because anyone can type someone else's email address: otherwise the
 * booking form could be used to send strangers a message of your choice.
 */

export type Email = { subject: string; body: string };

type Shop = { name: string; address: string };
type Appointment = {
  service: string; barber: string; starts_at: Date; ends_at: Date; price_pence: number;
};

const when = (at: Date) => `${formatDate(at)} at ${formatTime(at)}`;
const lines = (...parts: (string | false)[]) => parts.filter((part) => part !== false).join("\n\n");

const details = (item: Appointment, shop: Shop) => [
  `${item.service} with ${item.barber}`,
  `${when(item.starts_at)} (${formatDuration(item.starts_at, item.ends_at)})`,
  `${formatPence(item.price_pence)}, paid at the shop`,
  ...(shop.address ? [shop.address] : []),
].join("\n");

/** 120 becomes "2 hours". */
export function formatMinutes(minutes: number): string {
  const [amount, unit] = minutes >= 60 && minutes % 60 === 0 ? [minutes / 60, "hour"] : [minutes, "minute"];
  return `${amount} ${unit}${amount === 1 ? "" : "s"}`;
}

const manage = (link: string, cutoffMinutes: number) => cutoffMinutes > 0
  ? `See, move or cancel it here, until ${formatMinutes(cutoffMinutes)} before:\n${link}`
  : `See, move or cancel it here:\n${link}`;

export type BookingEmail = {
  shop: Shop; appointment: Appointment; link: string; cutoffMinutes: number;
};

/** Pressing the button on the booking page proves the address is theirs. */
export const confirmedEmail = (data: BookingEmail & { askedForMarketing: boolean }): Email => ({
  subject: `Booked: ${when(data.appointment.starts_at)} at ${data.shop.name}`,
  body: lines(
    `You're booked in at ${data.shop.name}.`,
    details(data.appointment, data.shop),
    manage(data.link, data.cutoffMinutes),
    data.askedForMarketing && `The box for offers and reminders from ${data.shop.name} was ticked. They stay off unless you turn them on from that page.`,
    "If you didn't make this booking, please cancel it with the link above.",
  ),
});

export const movedEmail = (data: BookingEmail): Email => ({
  subject: `Changed: now ${when(data.appointment.starts_at)} at ${data.shop.name}`,
  body: lines(
    `Your booking at ${data.shop.name} has changed. It is now:`,
    details(data.appointment, data.shop),
    manage(data.link, data.cutoffMinutes),
  ),
});

export const reminderEmail = (data: BookingEmail): Email => ({
  subject: `Reminder: ${when(data.appointment.starts_at)} at ${data.shop.name}`,
  body: lines(
    `A reminder of your booking at ${data.shop.name}.`,
    details(data.appointment, data.shop),
    `Can't make it? Please let us know, so someone else can have the time. ${manage(data.link, data.cutoffMinutes)}`,
  ),
});

export const cancelledEmail = (data: { shop: Shop; appointment: Appointment; bookLink: string }): Email => ({
  subject: `Cancelled: ${when(data.appointment.starts_at)} at ${data.shop.name}`,
  body: lines(
    `This booking at ${data.shop.name} is cancelled:`,
    details(data.appointment, data.shop),
    `Book another time here:\n${data.bookLink}`,
  ),
});

export const offerEmail = (data: {
  shop: Shop; appointment: Appointment; expiresAt: Date; link: string; leaveLink: string;
}): Email => ({
  subject: `A time has opened: ${when(data.appointment.starts_at)} at ${data.shop.name}`,
  body: lines(
    `A time you're waiting for has opened at ${data.shop.name}.`,
    details(data.appointment, data.shop),
    `It's held for you until ${formatTime(data.expiresAt)}. After that it goes to the next person.\nTake it here:\n${data.link}`,
    `Leave the waitlist:\n${data.leaveLink}`,
  ),
});

/** The owner has read and approved the text. Everything else is fixed. */
export const winbackEmail = (data: { shop: Shop; text: string; link: string; stopLink: string }): Email => ({
  subject: `Time for your next visit to ${data.shop.name}?`,
  body: lines(
    data.text,
    `Book a time here:\n${data.link}`,
    [data.shop.name, ...(data.shop.address ? [data.shop.address] : [])].join("\n"),
    `You're getting this because you said yes to offers and reminders from ${data.shop.name}. Stop them here:\n${data.stopLink}`,
  ),
});

export const waitlistEmail = (data: {
  shop: Shop; service: string; barber: string | null; wanted: Wanted; leaveLink: string;
}): Email => ({
  subject: `You're on the waitlist at ${data.shop.name}`,
  body: lines(
    `If a time opens at ${data.shop.name}, we'll email you.`,
    `${data.service} with ${data.barber ?? "any barber"}\n${formatWanted(data.wanted)}`,
    "Each time is only held for you for a few minutes, so open the email as soon as you see it. This isn't a booking.",
    `If you've changed your mind, or this wasn't you, leave the waitlist here:\n${data.leaveLink}`,
  ),
});
