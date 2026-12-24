import "server-only";
import { z } from "zod";
import { TEMPLATES, templateId, type TemplateName } from "@/core/whatsapp";
import { SendError } from "./messenger";

export type OutgoingWhatsApp = {
  shopId: string;
  channel: "whatsapp";
  /** Meta's id for the shop's number. */
  from: string;
  /** A number such as +447700900001, or Meta's own id for the person. */
  to: string;
  /** Our id for this message. Meta sends it back with news of the delivery. */
  key: string;
  content:
    | { type: "text"; body: string }
    /** Approved by Meta beforehand. The button ends with a private part. */
    | { type: "template"; name: string; params: string[]; linkEnd: string };
  /** What the client reads, for the development inbox. */
  preview: string;
};

/** Every WhatsApp message goes through one of these. */
export type WhatsAppSender = {
  /** Throws SendError if Meta did not accept it. Returns Meta's id. */
  send(message: OutgoingWhatsApp): Promise<string>;
};

export const GRAPH = "https://graph.facebook.com/v27.0";
const TIMEOUT_MS = 10_000;

const accepted = z.object({ messages: z.array(z.object({ id: z.string().min(1) })).min(1) });
const refused = z.object({ error: z.object({ code: z.number().int() }) });
/** Meta's codes for "busy, try again". Any other code will not get better by itself. */
const passing = new Set([1, 2, 4, 80007, 130429, 131000, 131016, 131056, 131057, 133004]);

/**
 * Sends with Meta's Cloud API, directly. Meta has no way to say "this is the
 * same message again", so a message that may have gone is never sent twice.
 */
export function metaSender(accessToken: string): WhatsAppSender {
  return {
    async send({ from, to, key, content }) {
      const response = await fetch(`${GRAPH}/${encodeURIComponent(from)}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp", recipient_type: "individual",
          ...(to.startsWith("+") ? { to } : { recipient: to }),
          biz_opaque_callback_data: key,
          ...(content.type === "text"
            ? { type: "text", text: { preview_url: false, body: content.body.slice(0, 4096) } }
            : { type: "template", template: {
              name: content.name, language: { code: "en_GB" }, components: [
                { type: "body", parameters: content.params.map((text) => ({ type: "text", text })) },
                { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: content.linkEnd }] },
              ],
            } }),
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }).catch((error: unknown) => {
        throw new SendError("unknown", error instanceof Error ? error.name : "network");
      });
      const answer: unknown = await response.json().catch(() => null);
      if (response.ok) {
        const sent = accepted.safeParse(answer);
        if (!sent.success) throw new SendError("unknown", "unreadable answer");
        return sent.data.messages[0]!.id;
      }
      const code = refused.safeParse(answer).data?.error.code;
      if (code === undefined) throw new SendError("unknown", String(response.status));
      throw new SendError(passing.has(code) ? "later" : "refused", `${response.status} ${code}`);
    },
  };
}

/** What Meta needs in order to approve a template. */
export function templateRequest(name: TemplateName, site: string) {
  const { category, body, button, path, example } = TEMPLATES[name];
  return {
    name: templateId(name), language: "en_GB", category: category.toUpperCase(),
    components: [
      { type: "BODY", text: body, example: { body_text: [example] } },
      { type: "BUTTONS", buttons: [{ type: "URL", text: button, url: `${site}${path}{{1}}`, example: [`${site}${path}example`] }] },
    ],
  };
}
