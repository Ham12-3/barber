import { z } from "zod";
import { formatPence } from "@/core/money";
import { formatDate, formatTime } from "@/core/time";
import type { Appointment } from "@/core/chat";
import {
  confirmProposal, findOwnBookings, proposeBooking, proposeCancel, proposeMove, type Action, type Proposal,
} from "@/services/proposals";
import { date, defineTool, email, id, instant, showTime, slotTaken, time, type ToolContext, type ToolResult } from "./tool";

const show = (item: Appointment) => {
  const at = new Date(item.starts_at);
  return { service: item.service, barber: item.barber, day: formatDate(at), time: formatTime(at), price: formatPence(item.price_pence) };
};

function proposed(context: ToolContext, { id: proposal_id, action, details }: Proposal): ToolResult {
  // Only the newest proposal is shown, so only that one can be agreed to.
  context.cards = [...context.cards.filter((card) => card.kind !== "proposal"), { kind: "proposal", proposalId: proposal_id }];
  const outcome = { book: "booked", move: "moved", cancel: "cancelled" }[action];
  return {
    status: `NOT ${outcome} yet. Tell the client these details and ask them to confirm. Confirm only after their next message clearly agrees.`,
    proposal_id, details: show(details.appointment), ...(details.was ? { currently: show(details.was) } : {}),
  };
}

const VERIFY = "The client is not verified, or it has run out. Ask for the email they booked with and use request_verification.";
const NONE_HERE = "This WhatsApp number has no upcoming bookings here. Bookings made on the website can be changed from the link in their confirmation email. If the client is sure, offer to pass them to the shop.";
const problems = {
  unknown: "There is no such proposal in this chat. Make a new one with the full details.",
  not_shown: "The client has not seen this proposal yet. Tell them the details, ask them to confirm, and wait for their next message.",
  expired: "That proposal has run out. Make a new one with the full details and ask the client again.",
  refused: "This can't be booked online. You don't know why, so don't guess. Offer to pass the client to the shop.",
  not_offered: "That service isn't offered, or not by that barber. Use list_services for what is.",
  price_changed: "The price has changed since the client saw it, so nothing was done. Make a new proposal and tell them the new price.",
  not_verified: VERIFY,
  not_found: "There is no such upcoming booking for this client. Use find_my_bookings.",
  not_open: "That booking is already finished or cancelled.",
  too_late: "It is too close to the appointment for the client to change it here. Use handover_to_human.",
  no_change: "The booking is already at that time with that barber.",
};

async function confirmed(context: ToolContext, action: Action, proposalId: string): Promise<ToolResult> {
  const result = await confirmProposal(context, action, proposalId);
  if (!result.ok) return result.error === "slot_taken" ? slotTaken(context, result.next) : { error: explain(context, result.error) };
  context.cards = [...context.cards.filter((card) => card.kind !== "proposal"), { kind: "done", proposalId }];
  return {
    status: { book: "Done. It is booked.", move: "Done. It is moved.", cancel: "Done. It is cancelled." }[action],
    details: show(result.proposal.details.appointment),
    note: context.whatsappUser
      ? "The server adds these details under your message, so don't repeat them all."
      : "The client can see these details under your message, and an email with them is on its way.",
  };
}

/** On WhatsApp everyone is verified, so not being so only means there is nothing to find. */
const explain = (context: ToolContext, error: keyof typeof problems) =>
  (error === "not_verified" && context.whatsappUser ? NONE_HERE : problems[error]);

const CONFIRM_ID = "Null the first time. Once the client has agreed, the proposal_id you were given, with every other field null.";
const MISSING = "Nothing was done. Give either a proposal_id to confirm, or all the details for a new proposal.";

const bookingFields = {
  proposal_id: id(CONFIRM_ID).nullable(),
  service_id: id("From list_services.").nullable(),
  barber_id: id("The barber's id, or null for any barber.").nullable(),
  date: date("YYYY-MM-DD").nullable(),
  time: time("Start time, HH:MM.").nullable(),
  client_name: z.string().trim().max(120).nullable().describe("The name the client gave in this chat."),
};
const bookingTool = {
  name: "create_booking",
  description: "Books an appointment in two steps. First call it with all the details: it checks them and saves a proposal, but books nothing. After the client has seen the details and agreed in a new message, call it again with only proposal_id to book.",
};

async function book(
  context: ToolContext, input: z.output<z.ZodObject<typeof bookingFields>>, email: string | null,
): Promise<ToolResult> {
  if (input.proposal_id) return confirmed(context, "book", input.proposal_id);
  const { service_id, date: day, time: clock, client_name } = input;
  if (!service_id || !day || !clock) return { error: MISSING };
  if (!context.whatsappUser && !(client_name && email)) {
    return { error: "Nothing was done. Ask the client for their name and email first." };
  }
  if (!client_name) return { error: "Nothing was done. Ask the client for their name first." };
  const result = await proposeBooking(context, {
    serviceId: service_id, barberId: input.barber_id, startsAt: instant(day, clock), name: client_name, email,
  });
  if (result.ok) return proposed(context, result.proposal);
  return result.error === "slot_taken" ? slotTaken(context, result.next) : { error: problems[result.error] };
}

export const createBooking = defineTool({
  ...bookingTool,
  input: z.object({ ...bookingFields, client_email: email("The email the client gave in this chat.").nullable() }),
  run: (input, context) => book(context, input, input.client_email),
});

/** No email: the number they write from says who they are. */
export const createWhatsAppBooking = defineTool({
  ...bookingTool,
  input: z.object({
    ...bookingFields, client_name: bookingFields.client_name.describe("name_on_record, or the name the client gave in this chat."),
  }),
  run: (input, context) => book(context, input, null),
});

export const findMyBookings = defineTool({
  name: "find_my_bookings",
  description: "The verified client's upcoming bookings. Only works once client_verified is true.",
  input: z.object({}),
  async run(_, context) {
    const bookings = await findOwnBookings(context);
    if (!bookings) return context.whatsappUser ? { bookings: [], note: NONE_HERE } : { error: VERIFY };
    if (bookings.length === 0 && context.whatsappUser) return { bookings: [], note: NONE_HERE };
    return {
      bookings: bookings.map((booking) => ({
        booking_id: booking.id, service: booking.service, barber: booking.barber, ...showTime(booking.starts_at),
        price: formatPence(booking.price_pence), can_change_here: !booking.too_late,
      })),
    };
  },
});

export const rescheduleBooking = defineTool({
  name: "reschedule_booking",
  description: "Moves a verified client's booking in two steps, like create_booking. First give booking_id and the new date and time: this changes nothing. After the client agrees in a new message, call it again with only proposal_id.",
  input: z.object({
    proposal_id: id(CONFIRM_ID).nullable(),
    booking_id: id("From find_my_bookings.").nullable(),
    barber_id: id("Null keeps the same barber.").nullable(),
    date: date("New date, YYYY-MM-DD.").nullable(),
    time: time("New start time, HH:MM.").nullable(),
  }),
  async run(input, context) {
    if (input.proposal_id) return confirmed(context, "move", input.proposal_id);
    if (!input.booking_id || !input.date || !input.time) return { error: MISSING };
    const result = await proposeMove(context, {
      bookingId: input.booking_id, barberId: input.barber_id, startsAt: instant(input.date, input.time),
    });
    if (result.ok) return proposed(context, result.proposal);
    return result.error === "slot_taken" ? slotTaken(context, result.next) : { error: explain(context, result.error) };
  },
});

export const cancelBooking = defineTool({
  name: "cancel_booking",
  description: "Cancels a verified client's booking in two steps, like create_booking. First give booking_id: this changes nothing. After the client agrees in a new message, call it again with only proposal_id.",
  input: z.object({
    proposal_id: id(CONFIRM_ID).nullable(),
    booking_id: id("From find_my_bookings.").nullable(),
  }),
  async run(input, context) {
    if (input.proposal_id) return confirmed(context, "cancel", input.proposal_id);
    if (!input.booking_id) return { error: MISSING };
    const result = await proposeCancel(context, input.booking_id);
    if (result.ok) return proposed(context, result.proposal);
    return result.error === "slot_taken" ? slotTaken(context, result.next) : { error: explain(context, result.error) };
  },
});
