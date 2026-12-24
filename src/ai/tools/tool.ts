import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { Slot } from "@/core/availability";
import { formatPence } from "@/core/money";
import { formatDate, formatTime, londonDate, londonInstant, minutesOf } from "@/core/time";
import type { SavedCard } from "@/services/cards";
import type { Later } from "@/services/later";
import type { Chat } from "@/services/proposals";
import type { PublicShop } from "@/services/public-shop";

/** Everything the server knows that the AI must not be able to choose. */
export type ToolContext = Chat & {
  shop: PublicShop;
  later: Later;
  /** Shown to the client under the reply. */
  cards: SavedCard[];
  /** Ends the turn: a person has the chat now. */
  handedOver: boolean;
  /** Start times found free while answering, as HH:MM, for the suggested replies. */
  freeTimes: string[];
};

/** "error" is written for the AI: what went wrong and what to do about it. */
export type ToolResult = { error: string; [detail: string]: unknown } | { error?: undefined; [detail: string]: unknown };

export type Tool = {
  definition: Anthropic.Tool;
  run(input: unknown, context: ToolContext): Promise<ToolResult>;
};

/** Checks every input again, whatever the model was asked to send. */
export function defineTool<Input extends z.ZodObject>(tool: {
  name: string; description: string; input: Input;
  run(input: z.output<Input>, context: ToolContext): Promise<ToolResult>;
}): Tool {
  const schema = z.toJSONSchema(tool.input, { io: "input" });
  delete schema.$schema;
  return {
    definition: {
      name: tool.name, description: tool.description, strict: true,
      input_schema: { ...schema, type: "object", additionalProperties: false },
    },
    async run(raw, context) {
      const input = tool.input.safeParse(raw);
      if (!input.success) {
        const problems = input.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
        return { error: `Nothing was done. Fix these and try again. ${problems.join(" ")}` };
      }
      return tool.run(input.data, context);
    },
  };
}

// Refinements are checked here but left out of the schema the API sees, because
// strict tools accept only part of JSON Schema.
const check = (text: string, test: z.ZodType, message: string) =>
  z.string().refine((value) => test.safeParse(value).success, message).describe(text);

export const id = (text: string) => check(text, z.uuid(), "Use an id exactly as another tool gave it.");
export const date = (text: string) => check(text, z.iso.date(), "Use a real date as YYYY-MM-DD.");
export const time = (text: string) =>
  check(text, z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), "Use a 24-hour time as HH:MM.");
export const email = (text: string) =>
  z.string().refine((value) => z.email().max(254).safeParse(value.trim()).success, "That is not an email address. Ask the client for it.")
    .transform((value) => value.trim().toLowerCase()).describe(text);

export const instant = (day: string, clock: string) => londonInstant(day, minutesOf(clock));

export const showTime = (at: Date) => ({ date: londonDate(at), day: formatDate(at), time: formatTime(at) });
export const showSlots = (slots: Slot[]) => slots.map((slot) => ({
  ...showTime(slot.starts_at), barber: slot.barber_name, barber_id: slot.barber_id, price: formatPence(slot.price_pence),
}));

export function slotTaken(context: ToolContext, next: Slot[]): ToolResult {
  if (next.length === 0) return { error: "That time is not free. Nothing was changed. Use check_availability to find another." };
  rememberTimes(context, next);
  return { error: "That time is not free. Nothing was changed. Offer the client these next free times.", next_free_times: showSlots(next) };
}

export const rememberTimes = (context: ToolContext, slots: Slot[]) => {
  context.freeTimes.push(...slots.map((slot) => formatTime(slot.starts_at)));
};
