import type { Card, Appointment as ChatAppointment } from "./chat";
import { formatPence } from "./money";
import { formatDate, formatTime } from "./time";

/** WhatsApp's own rules and prices, and the wording of what we send there. */

// Prices ---------------------------------------------------------------------

export type Category = "service" | "utility" | "marketing";

/**
 * Millionths of a pound for each message, from Meta's GBP rate card for 1
 * October 2026. Other countries cost different amounts, so any number outside
 * the UK is counted at the dearest rate on the card.
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing
 */
const UK: Record<Category, number> = { service: 15_900, utility: 15_900, marketing: 45_800 };
const ELSEWHERE: Record<Category, number> = { service: 39_700, utility: 39_700, marketing: 115_200 };

/** Someone who hides their number could be anywhere, so they count as abroad. */
export const messageMicros = (to: string, category: Category) => (to.startsWith("+44") ? UK : ELSEWHERE)[category];

/** Kept back from the monthly limit, so reminders and the owner's replies still go. */
export const ASSISTANT_SHARE = 0.9;

// The 24-hour window ---------------------------------------------------------

const DAY_MS = 86_400_000;
/** Stops a little early, because sending takes a moment. */
const MARGIN_MS = 5 * 60_000;

/** Whether an ordinary message is allowed. If not, only an approved template is. */
export const windowIsOpen = (lastClientAt: Date | null, now: Date) =>
  lastClientAt !== null && now.getTime() - lastClientAt.getTime() < DAY_MS - MARGIN_MS;

// Opting out -----------------------------------------------------------------

const word = (text: string) => text.toLowerCase().replace(/[^a-z ]/g, "").trim();
/** The whole message must say so. "Stop by at 3?" is not an opt-out. */
export const asksToStop = (text: string) => ["stop", "stop all", "unsubscribe", "opt out", "stop messages"].includes(word(text));
export const asksToStart = (text: string) => ["start", "unstop"].includes(word(text));

export const STOPPED = (shopName: string) =>
  `Done. ${shopName} won't message you again, except to answer you here. That includes booking reminders. Send START to turn them back on.`;
export const STARTED = (shopName: string) => `Done. ${shopName} can send you booking reminders again.`;

// Templates ------------------------------------------------------------------

type Template = {
  category: Exclude<Category, "service">;
  /** Approved by Meta word for word. {{1}} and so on are filled in when sent. */
  body: string;
  button: string;
  /** Where the button goes, before the private part of the address. */
  path: string;
  example: string[];
};

const EXAMPLE = ["Northgate Barbers", "Haircut", "Marcus", "Friday 2 January", "14:30", "£22"];

/**
 * Everything we can say outside the 24-hour window. Changing any wording needs
 * a new name, because Meta approves each one. The same words are used inside
 * the window, so there is only one version of each.
 */
export const TEMPLATES = {
  booking_confirmed: {
    category: "utility", button: "See your booking", path: "/b/", example: EXAMPLE,
    body: "You're booked in at {{1}}: {{2}} with {{3}} on {{4}} at {{5}}, for {{6}}. Use the button to see, move or cancel it.",
  },
  booking_moved: {
    category: "utility", button: "See your booking", path: "/b/", example: EXAMPLE,
    body: "Your booking at {{1}} has changed. It is now {{2}} with {{3}} on {{4}} at {{5}}, for {{6}}. Use the button to see, move or cancel it.",
  },
  booking_reminder: {
    category: "utility", button: "See your booking", path: "/b/", example: EXAMPLE,
    body: "A reminder of your booking at {{1}}: {{2}} with {{3}} on {{4}} at {{5}}, for {{6}}. If you can't make it, please use the button to tell us.",
  },
  booking_cancelled: {
    category: "utility", button: "Book another time", path: "/s/", example: EXAMPLE,
    body: "Your booking at {{1}} is cancelled: {{2}} with {{3}} on {{4}} at {{5}}, for {{6}}. Use the button if you'd like another time.",
  },
  slot_offer: {
    category: "utility", button: "Take this time", path: "/offer/", example: [...EXAMPLE, "15:10"],
    body: "A time you asked to wait for has opened at {{1}}: {{2}} with {{3}} on {{4}} at {{5}}, for {{6}}. It's held for you until {{7}}, then it goes to the next person. Use the button to take it.",
  },
  waitlist_joined: {
    category: "utility", button: "Leave the waitlist", path: "/waiting/", example: ["Northgate Barbers", "Haircut", "any barber"],
    body: "You're on the waitlist at {{1}} for {{2}} with {{3}}. If a time opens, we'll message you here. This isn't a booking. Use the button if you've changed your mind.",
  },
} as const satisfies Record<string, Template>;

export type TemplateName = keyof typeof TEMPLATES;
/** Meta's name for it. The number goes up when the wording changes. */
export const templateId = (name: TemplateName) => `chairfull_${name}_1`;

export type Notice = { template: TemplateName; params: string[]; /** The private end of the button's address. */ linkEnd: string };

type Appointment = { shop: string; service: string; barber: string; starts_at: Date; price_pence: number };
/** Meta refuses new lines, tabs and long gaps inside a template. */
const tidy = (text: string) => text.replace(/\s+/g, " ").trim() || "-";
export const appointmentParams = (item: Appointment) => [
  item.shop, item.service, item.barber, formatDate(item.starts_at), formatTime(item.starts_at), formatPence(item.price_pence),
].map(tidy);

export const fillTemplate = ({ template, params }: Pick<Notice, "template" | "params">) =>
  TEMPLATES[template].body.replace(/\{\{(\d+)\}\}/g, (_, index: string) => params[Number(index) - 1] ?? "-");

/** The same message as ordinary text, with the button as a link. */
export const noticeText = (notice: Notice, site: string) => {
  const { button, path } = TEMPLATES[notice.template];
  return `${fillTemplate(notice).replace(/Use the button/g, "Use the link").replace(/use the button/g, "use the link")}\n\n${button}:\n${site}${path}${notice.linkEnd}`;
};

// Chat -----------------------------------------------------------------------

/** Always the start of the first reply. Fixed here, so it can never be left out. */
export const whatsappGreeting = (shopName: string) => `Hi, I'm the AI assistant at ${shopName}. You can ask for a person at any time.`;

/** Someone may be passed on before the assistant has said a word, so it says what it is. */
export const whatsappHandover = (shopName: string) =>
  `This is the AI assistant at ${shopName}. I've passed this to the team, who will reply here. I'll stay quiet for now.`;

/** When the assistant can't answer, because of its limits or a fault. */
export const whatsappOff = (shopName: string, bookLink: string) =>
  `This is an automatic message from ${shopName}. Our AI assistant can't answer just now. You can book here:\n${bookLink}\n\nThe team can see your message too, and will reply here when they can.`;

const show = (item: ChatAppointment) => {
  const at = new Date(item.starts_at);
  return `${item.service} with ${item.barber}\n${formatDate(at)} at ${formatTime(at)}\n${formatPence(item.price_pence)}, paid at the shop`;
};
const asking = { book: "Not booked yet", move: "Not moved yet. It would change to", cancel: "Not cancelled yet" };
const done = { book: "Booked", move: "Moved to", cancel: "Cancelled" };

/** What the chat page shows as boxes, written out. The facts come from the database. */
export function cardText(card: Card, site: string, shopSlug: string): string | null {
  switch (card.kind) {
    case "proposal": return `${asking[card.action]}:\n${show(card.appointment)}`;
    case "done": return [
      `${done[card.action]}:\n${show(card.appointment)}`, card.link && `See, move or cancel it:\n${site}${card.link}`,
    ].filter(Boolean).join("\n\n");
    case "form": return `Book here:\n${site}/s/${shopSlug}/book`;
    // Never used here: the number already says who they are.
    case "code": return null;
  }
}
