// What a chat looks like to the person having it. Shared by the server, the
// chat page and the owner's inbox.

export const LONGEST_MESSAGE = 1000;

/** Always the first thing in a chat. Fixed here, so it can never be left out. */
export const greeting = (shopName: string) =>
  `Hi, I'm the AI assistant at ${shopName}. I can answer questions, book you in, or change a booking. What would you like?`;

export type Appointment = {
  service: string;
  barber: string;
  starts_at: string;
  ends_at: string;
  price_pence: number;
};

/** Shown under a message. Filled in from the database, never from the AI's words. */
export type Card =
  | { kind: "proposal"; action: "book" | "move" | "cancel"; appointment: Appointment; was: Appointment | null; name: string | null }
  | { kind: "done"; action: "book" | "move" | "cancel"; appointment: Appointment; link: string | null }
  /** The separate box for a one-time code. */
  | { kind: "code" }
  /** A link to the normal booking form. */
  | { kind: "form" };

export type ChatMessage = {
  id: string;
  author: "client" | "ai" | "staff" | "system";
  text: string;
  cards: Card[];
  at: string;
  /** Sent over WhatsApp, but it didn't arrive. */
  undelivered?: boolean;
};

export type ChatView = {
  messages: ChatMessage[];
  /** With a person. The AI stays silent until the owner turns it back on. */
  paused: boolean;
  verified: boolean;
  /** A reply is on its way, for example after reloading the page. */
  answering: boolean;
  /** Replies they can tap instead of typing. See src/core/suggestions.ts. */
  suggestions: string[];
};

/** Why a message, code or button press didn't work. */
export type ChatProblem = "too_many" | "busy" | "closed" | "no_chat" | "wrong_code";

export const HANDOVER_REASONS = {
  asked_for_person: "Asked for a person",
  complaint: "Has a complaint",
  unsure: "The assistant wasn't sure",
  taken_over: "You took over",
  assistant_off: "The assistant was off or over its limit",
} as const;
export type HandoverReason = keyof typeof HANDOVER_REASONS;
