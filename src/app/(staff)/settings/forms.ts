import { z } from "zod";
import { hoursProblem, WEEKDAYS, type DayHours } from "@/core/hours";
import { parsePounds } from "@/core/money";
import { minutesOf } from "@/core/time";

// Every settings form is checked here before it reaches a service.

const text = (label: string, longest: number) =>
  z.string().trim().min(1, `Enter ${label}.`).max(longest, `Keep this under ${longest} characters.`);
const optionalText = (longest: number) => z.string().trim().max(longest, `Keep this under ${longest} characters.`);
const ticked = z.literal("on").optional().transform((value) => value === "on");
const whole = (low: number, high: number, unit: string) =>
  z.string().trim().regex(/^\d+$/, "Enter a whole number.").transform(Number)
    .refine((value) => value >= low && value <= high, `Enter ${low} to ${high} ${unit}.`);
const pounds = z.string().transform((value, context) => {
  const pence = parsePounds(value);
  if (pence === null) context.addIssue({ code: "custom", message: "Enter a price such as 22 or 22.50." });
  return pence ?? 0;
});
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time.").transform(minutesOf);
const date = z.iso.date("Enter a date.");

export const id = z.uuid();
const serviceLength = whole(5, 480, "minutes");

export const shopForm = z.object({
  name: text("the shop's name", 120),
  address: optionalText(300),
  booking_notice_minutes: whole(0, 10_080, "minutes"),
  booking_window_days: whole(1, 365, "days"),
});

export const rulesForm = z.object({
  cancel_cutoff_minutes: whole(0, 10_080, "minutes"),
  overdue_multiplier: z.coerce.number().min(1).max(5),
});

export const serviceForm = z.object({
  name: text("a name", 80),
  description: optionalText(300),
  duration_minutes: serviceLength,
  price_pence: pounds,
  active: ticked,
});

export const newBarberForm = z.object({ display_name: text("a name", 80) });
export const barberForm = z.object({ display_name: text("a name", 80), active: ticked });

export const inviteForm = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("Enter an email address.")),
});

const blankOr = <T extends z.ZodType>(schema: T) =>
  z.union([z.string().trim().length(0).transform(() => null), schema]);

/** One service on a barber's list. Blank means "same as the service". */
export const offeredForm = z.object({
  service_id: id,
  offered: ticked,
  price_pence: blankOr(pounds),
  duration_minutes: blankOr(serviceLength),
});

const dateRange = { from: date, to: date, reason: optionalText(120) };
const inOrder = (value: { from: string; to: string }) => value.to >= value.from;
const orderProblem = { path: ["to"], message: "The last day must not be before the first." };

export const closureForm = z.object(dateRange).refine(inOrder, orderProblem);

export const timeOffForm = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("days"), ...dateRange }).refine(inOrder, orderProblem)
    .transform(({ from, to, reason }) => ({ from, to, reason, part: null })),
  z.object({ kind: z.literal("part"), from: date, start: clock, end: clock, reason: optionalText(120) })
    .refine((value) => value.end > value.start, { path: ["end"], message: "The end must be after the start." })
    .transform(({ from, start, end, reason }) => ({ from, to: from, reason, part: { start, end } })),
]);

/** Fields are named by day, such as "start-1" for Monday. */
export function readHours(form: FormData): { week: DayHours[] } | { errors: Record<string, string> } {
  const week: DayHours[] = [];
  const errors: Record<string, string> = {};
  for (const [index, name] of WEEKDAYS.entries()) {
    const weekday = index + 1;
    if (form.get(`works-${weekday}`) !== "on") continue;
    const read = (field: string) => clock.safeParse(form.get(`${field}-${weekday}`));
    const [start, end] = [read("start"), read("end")];
    const hasBreak = form.get(`break-${weekday}`) === "on";
    const [breakStart, breakEnd] = hasBreak ? [read("breakStart"), read("breakEnd")] : [];
    if (!start.success || !end.success || (hasBreak && !(breakStart?.success && breakEnd?.success))) {
      errors[`day-${weekday}`] = `${name}: fill in every time.`;
      continue;
    }
    const day: DayHours = {
      weekday,
      work: [{ start: start.data, end: end.data }],
      breaks: breakStart?.success && breakEnd?.success ? [{ start: breakStart.data, end: breakEnd.data }] : [],
    };
    const problem = hoursProblem(day);
    if (problem) errors[`day-${weekday}`] = problem;
    week.push(day);
  }
  return Object.keys(errors).length > 0 ? { errors } : { week };
}
