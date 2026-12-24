import { z } from "zod";
import { WEEKDAYS } from "@/core/hours";
import { minutesOf } from "@/core/time";
import { formatWanted } from "@/core/waitlist";
import type { Contact } from "@/services/contact";
import { joinWaitlist as join } from "@/services/waitlist";
import { date, defineTool, email, id, time, type ToolContext, type ToolResult } from "./tool";

const problems = {
  refused: "They can't be added online. You don't know why, so don't guess. Offer to pass the client to the shop.",
  not_offered: "That service isn't offered, or not by that barber. Use list_services for what is.",
  bad_dates: "Those dates don't work. They must start today or later, include one of the weekdays, stay within the furthest_ahead limit in get_shop_info, and latest_time must be after earliest_time.",
};

const fields = {
  service_id: id("From list_services."),
  barber_id: id("From list_services. Null for any barber.").nullable(),
  weekdays: z.array(z.enum(WEEKDAYS)).describe("Days that suit them. All seven if they don't mind."),
  earliest_time: time("Earliest start, HH:MM."),
  latest_time: time("Latest start, HH:MM."),
  from_date: date("First date, YYYY-MM-DD."),
  to_date: date("Last date, YYYY-MM-DD."),
  client_name: z.string().trim().max(120).describe("The name the client gave in this chat."),
};

async function add(
  { shopId, address, now }: ToolContext, input: z.output<z.ZodObject<typeof fields>>, contact: Contact, how: string,
): Promise<ToolResult> {
  if (!input.client_name) return { error: "Nothing was done. Ask the client for their name first." };
  if (input.weekdays.length === 0) return { error: "Nothing was done. Ask which days suit them." };
  const wanted = {
    weekdays: input.weekdays.map((name) => WEEKDAYS.indexOf(name) + 1),
    earliest: minutesOf(input.earliest_time), latest: minutesOf(input.latest_time),
    from: input.from_date, to: input.to_date,
  };
  const result = await join(shopId, {
    ...contact, serviceId: input.service_id, barberId: input.barber_id, wanted, name: input.client_name, address,
  }, now, "ai");
  if (!result.ok) return { error: problems[result.error] };
  return {
    status: `They are on the waitlist. This is not a booking. ${how} with a link to leave the list is on its way.`,
    waiting_for: formatWanted(wanted),
  };
}

export const joinWaitlist = defineTool({
  name: "join_waitlist",
  description: "Puts the client on the waitlist, to be emailed if someone cancels a time that suits them. Use it only after they say they want this. It books nothing.",
  input: z.object({ ...fields, client_email: email("The email the client gave in this chat.") }),
  run: (input, context) => add(context, input, { email: input.client_email }, "An email"),
});

export const joinWaitlistOnWhatsApp = defineTool({
  name: "join_waitlist",
  description: "Puts the client on the waitlist, to be messaged here if someone cancels a time that suits them. Use it only after they say they want this. It books nothing.",
  input: z.object({ ...fields, client_name: fields.client_name.describe("name_on_record, or the name the client gave in this chat.") }),
  async run(input, context) {
    if (!context.whatsappUser) return { error: "This only works on WhatsApp." };
    const { conversationId, whatsappUser: user } = context;
    return add(context, input, { whatsapp: { conversationId, user } }, "Another message");
  },
});
