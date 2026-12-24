// Replies a client can tap instead of typing. They are worked out here from the
// shop's own services and the free times the server looked up, never written by
// the AI, so they can't offer something that isn't real. Tapping one only sends
// it as a message, with every check that any message gets.

import type { Card } from "./chat";

/** Shown when a chat opens, and whenever nothing more fitting is known. */
export const ENQUIRIES = [
  "What are your prices?", "What's free today?", "When are you open?", "Where are you?", "I'd like to book", "Change my booking",
] as const;

const MOST_SHOWN = 6;
const MOST_TIMES = 4;

export type SuggestFrom = {
  /** What the AI just said. */
  reply: string;
  services: string[];
  barbers: string[];
  /** Start times the server found free while answering, as HH:MM. */
  freeTimes: string[];
};

/** What a card under a message calls for. Null when there is no card. */
export function suggestForCards(cards: Card[]): string[] | null {
  const card = cards.at(-1);
  if (!card) return null;
  switch (card.kind) {
    case "proposal": return [card.action === "cancel" ? "No, keep my booking" : "No, a different time"];
    case "done": return card.action === "cancel" ? ["Book a new time"] : ["Where are you?", "How do I pay?"];
    // The box for a code, or the link to the form, is the next step.
    case "code": case "form": return [];
  }
}

export function suggest({ reply, services, barbers, freeTimes }: SuggestFrom): string[] {
  const times = [...new Set(reply.match(/\b\d{2}:\d{2}\b/g) ?? [])].filter((time) => freeTimes.includes(time));
  // Only they can answer this. With several times on offer, choosing one comes first.
  if (times.length < 2 && /\byour (full |first )?(name|e-?mail)|\bname and (an )?e-?mail|\be-?mail (address )?(did )?you\b/i.test(reply)) return [];
  if (times.length > 0) return [...times.slice(0, MOST_TIMES).map(please), "What other times are free?"];

  const mentioned = namesIn(reply, services);
  if (mentioned.length > 1) return mentioned.slice(0, MOST_SHOWN).map(please);
  if (reply.includes("?")) {
    if (/\b(what|which) (service|cut|haircut|kind|type|sort)\b/i.test(reply)) return services.slice(0, MOST_SHOWN).map(please);
    if (/\b(what|which) (day|date|time)\b|\bwhen (would|do|did|suits)\b/i.test(reply)) return ["Today", "Tomorrow", "This weekend", "Any day"];
    if (/\bbarber\b/i.test(reply)) return ["Any barber", ...barbers.slice(0, MOST_SHOWN - 1)];
  }
  if (mentioned.length === 1) return ["I'd like to book that", "Which barbers do that?", "What's free today?"];
  return [...ENQUIRIES];
}

/** Leaves out questions this client has already asked. */
export const stillUseful = (suggestions: readonly string[], said: string[]) =>
  suggestions.filter((text) => !(ENQUIRIES as readonly string[]).includes(text) || !said.includes(text)).slice(0, MOST_SHOWN);

const please = (what: string) => `${what} please`;

/** In the order they appear. "Haircut and beard" is not also a "Haircut". */
function namesIn(text: string, names: string[]): string[] {
  let left = text.toLowerCase();
  const found: { name: string; at: number }[] = [];
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    const at = left.indexOf(name.toLowerCase());
    if (at < 0) continue;
    found.push({ name, at });
    left = left.replaceAll(name.toLowerCase(), " ".repeat(name.length));
  }
  return found.sort((a, b) => a.at - b.at).map(({ name }) => name);
}
