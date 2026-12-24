import { z } from "zod";
import { handOver } from "@/services/conversations";
import { requestCode } from "@/services/identity";
import { defineTool, email } from "./tool";

export const requestVerification = defineTool({
  name: "request_verification",
  description: "Starts checking who the client is. If the email is on a client's record, a one-time code goes to it, and a separate box appears for the client to type it in. The answer is always the same and never shows whether the email is known. Never ask for or accept the code in the chat.",
  input: z.object({ email: email("The email the client says they booked with.") }),
  async run(input, context) {
    const { shopId, conversationId, address, now, later } = context;
    const result = await requestCode(shopId, { conversationId, email: input.email, address }, now, later);
    if (!result.ok) return { error: "Too many codes have been asked for. Tell the client to try again in an hour, or offer to pass them to the shop." };
    if (!context.cards.some((card) => card.kind === "code")) context.cards.push({ kind: "code" });
    return { status: "Say: if that email matches a client, a code is on its way. It lasts 10 minutes and goes in the box below." };
  },
});

export const handoverToHuman = defineTool({
  name: "handover_to_human",
  description: "Passes the chat to a person at the shop and ends your part in it. Use it when the client asks for a person, complains, or you are unsure.",
  input: z.object({ reason: z.enum(["asked_for_person", "complaint", "unsure"]) }),
  async run({ reason }, context) {
    await handOver(context.shop, context.conversationId, reason, context.now, context.later);
    context.handedOver = true;
    return { status: "Passed to the shop." };
  },
});
