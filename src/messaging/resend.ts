import "server-only";
import { z } from "zod";
import { SendError, type Messenger } from "./messenger";

const ADDRESS = "https://api.resend.com/emails";
const TIMEOUT_MS = 10_000;

const accepted = z.object({ id: z.string().min(1) });
const refused = z.object({ name: z.string().max(60) });
/** These clear by themselves. Everything else in the 400s is our mistake. */
const passing = new Set([429, 500, 502, 503, 504]);

/** Sends email with Resend. Docs: https://resend.com/docs/api-reference/emails/send-email */
export function resendMessenger(settings: { apiKey: string; from: string }): Messenger {
  return {
    async send({ sender, to, subject, body, key, unsubscribeUrl }) {
      const response = await fetch(ADDRESS, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${settings.apiKey}`, "Content-Type": "application/json",
          // Resend keeps this for 24 hours, far longer than we keep trying.
          "Idempotency-Key": key,
        },
        body: JSON.stringify({
          from: `${plain(sender)} <${settings.from}>`, to: [to], subject, text: body,
          ...(unsubscribeUrl ? { headers: {
            "List-Unsubscribe": `<${unsubscribeUrl}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          } } : {}),
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      }).catch((error: unknown) => {
        throw new SendError("unknown", error instanceof Error ? error.name : "network");
      });
      const answer: unknown = await response.json().catch(() => null);
      if (response.ok) {
        const sent = accepted.safeParse(answer);
        if (!sent.success) throw new SendError("unknown", "unreadable answer");
        return sent.data.id;
      }
      const name = refused.safeParse(answer).data?.name ?? "";
      // The first try is still being worked on.
      const busy = response.status === 409 && name !== "invalid_idempotent_request";
      throw new SendError(passing.has(response.status) || busy ? "later" : "refused", `${response.status} ${name}`.trim());
    },
  };
}

/** Leaves nothing that could add another address or header. */
const plain = (name: string) => name.replace(/[^\p{L}\p{N}&' -]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80) || "ChairFull";
