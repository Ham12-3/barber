import { z } from "zod";
import { LONGEST_MESSAGE } from "./chat";

/** Reads what Meta sends us. Only ever used after its signature was checked. */

export type IncomingMessage = {
  kind: "message";
  /** Meta's id for the shop's number. It decides whose message this is. */
  numberId: string;
  /** Meta's id for the message, the same if it is sent again. */
  id: string;
  /** Meta's id for the person. It changes if their number passes to someone else. */
  user: string;
  /** Their number, or their id if they hide it. */
  to: string;
  text: string;
  at: Date;
};
export type DeliveryNews = {
  kind: "status"; numberId: string;
  /** Our own id for the message, which Meta sends back. */
  key: string;
  status: "sent" | "delivered" | "read" | "failed";
  /** Null when Meta didn't say. */
  charged: boolean | null;
  failure: string | null;
};
export type Preference = { kind: "preference"; numberId: string; user: string; marketing: boolean; at: Date };
/** A message that doesn't say who sent it. A number alone could now be someone else's. */
export type UnknownSender = { kind: "unknown_sender"; numberId: string };
export type WhatsAppEvent = IncomingMessage | DeliveryNews | Preference | UnknownSender;

const envelope = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(z.object({
    changes: z.array(z.object({
      field: z.string(),
      value: z.object({
        metadata: z.object({ phone_number_id: z.string().regex(/^\d{5,30}$/) }),
        messages: z.array(z.unknown()).optional(),
        statuses: z.array(z.unknown()).optional(),
        user_preferences: z.array(z.unknown()).optional(),
      }).nullable().catch(null),
    })),
  })),
});

const id = z.string().min(1).max(200);
const phone = z.string().regex(/^\d{7,15}$/);
const seconds = z.string().regex(/^\d{9,11}$/).transform((value) => new Date(Number(value) * 1000));

const message = z.object({
  id, timestamp: seconds, type: z.string(),
  from: phone.optional(), from_user_id: id.optional(),
  text: z.object({ body: z.string() }).optional(),
  button: z.object({ text: z.string() }).optional(),
  interactive: z.object({
    button_reply: z.object({ title: z.string() }).optional(), list_reply: z.object({ title: z.string() }).optional(),
  }).optional(),
  image: z.object({ caption: z.string().optional() }).optional(),
  video: z.object({ caption: z.string().optional() }).optional(),
});

const status = z.object({
  status: z.enum(["sent", "delivered", "read", "failed"]),
  biz_opaque_callback_data: z.uuid(),
  pricing: z.object({ type: z.string() }).optional(),
  errors: z.array(z.object({ code: z.number() })).optional(),
});

const preference = z.object({
  user_id: id, category: z.literal("marketing_messages"),
  value: z.enum(["stop", "resume"]), timestamp: z.union([seconds, z.number().transform((value) => new Date(value * 1000))]),
});

/** What we can't open. The owner sees the same words. */
const LABELS: Record<string, string> = {
  image: "[Photo]", video: "[Video]", audio: "[Voice message]", document: "[Document]", sticker: "[Sticker]",
  location: "[Location]", contacts: "[Contact]",
};
/** Nothing to answer. */
const IGNORED = new Set(["reaction", "system"]);

function textOf(item: z.output<typeof message>): string | null {
  if (IGNORED.has(item.type)) return null;
  const written = item.text?.body ?? item.button?.text ?? item.interactive?.button_reply?.title
    ?? item.interactive?.list_reply?.title;
  const caption = item.image?.caption ?? item.video?.caption;
  const text = (written ?? [LABELS[item.type] ?? "[Something we can't show]", caption].filter(Boolean).join(" "))
    // Postgres can't store this character.
    .replaceAll("\0", "").trim();
  return text.slice(0, LONGEST_MESSAGE) || null;
}

const keep = <T>(schema: z.ZodType<T>, list: unknown[] | undefined) =>
  (list ?? []).flatMap((item) => { const read = schema.safeParse(item); return read.success ? [read.data] : []; });

/** One bad item never stops the rest. Null if it isn't from WhatsApp at all. */
export function readWebhook(body: unknown): WhatsAppEvent[] | null {
  const read = envelope.safeParse(body);
  if (!read.success) return null;
  return read.data.entry.flatMap((entry) => entry.changes).flatMap(({ value }): WhatsAppEvent[] => {
    if (!value) return [];
    const numberId = value.metadata.phone_number_id;
    return [
      ...keep(message, value.messages).flatMap((item): WhatsAppEvent[] => {
        const user = item.from_user_id;
        const text = textOf(item);
        if (!text) return [];
        if (!user) return [{ kind: "unknown_sender", numberId }];
        const to = item.from ? `+${item.from}` : user;
        return [{ kind: "message", numberId, id: item.id, user, to, text, at: item.timestamp }];
      }),
      ...keep(status, value.statuses).map((item): WhatsAppEvent => ({
        kind: "status", numberId, key: item.biz_opaque_callback_data, status: item.status,
        charged: item.pricing ? item.pricing.type === "regular" : null, failure: item.errors?.[0] ? String(item.errors[0].code) : null,
      })),
      ...keep(preference, value.user_preferences).map((item): WhatsAppEvent => ({
        kind: "preference", numberId, user: item.user_id, marketing: item.value === "resume", at: item.timestamp,
      })),
    ];
  });
}
