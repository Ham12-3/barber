import Link from "next/link";
import { Notice } from "@/components/notice";
import type { Slot } from "@/core/availability";
import { formatPence } from "@/core/money";
import { formatDate, formatTime, formatWeekday, londonInstant } from "@/core/time";
import type { DayOfSlots } from "@/services/availability";

const noon = (date: string) => londonInstant(date, 720);

/** Two weeks of days, then the free times on one of them. Every choice is a link. */
export function SlotPicker({ days, date, dayHref, slotHref, showBarber, showPrice }: {
  days: DayOfSlots[];
  /** The day asked for. Without one, the first day with anything free. */
  date?: string;
  dayHref: (date: string) => string;
  slotHref: (slot: Slot) => string;
  showBarber?: boolean;
  showPrice?: boolean;
}) {
  const open = days.find((day) => day.date === date) ?? days.find((day) => day.slots.length > 0) ?? days[0];
  if (!open) return <Notice>That&apos;s further ahead than you can book.</Notice>;

  return (
    <>
      <nav aria-label="Choose a day">
        <ul className="grid grid-cols-7 gap-1">
          {days.map((day) => {
            const label = (
              <>
                <span className="text-xs">{formatWeekday(noon(day.date))}</span>
                <span className="text-lg font-semibold tabular-nums">{Number(day.date.slice(8))}</span>
              </>
            );
            const shape = "flex min-h-14 flex-col items-center justify-center rounded-lg";
            return (
              <li key={day.date}>
                {day.slots.length === 0 ? (
                  <span className={`${shape} text-muted-foreground line-through`}>
                    <span className="sr-only">Nothing free on {formatDate(noon(day.date))}</span>
                    <span aria-hidden="true" className="contents">{label}</span>
                  </span>
                ) : (
                  <Link
                    href={dayHref(day.date)} scroll={false} aria-label={formatDate(noon(day.date))}
                    aria-current={day.date === open.date ? "date" : undefined}
                    className={`${shape} border border-input bg-card outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=date]:border-primary aria-[current=date]:bg-primary aria-[current=date]:text-primary-foreground`}
                  >
                    {label}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      </nav>
      <section aria-labelledby="day" className="mt-6">
        <h2 id="day" className="mb-3 text-xl font-semibold">{formatDate(noon(open.date))}</h2>
        {open.slots.length === 0 ? <Notice>Nothing free on this day.</Notice> : (
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {open.slots.map((slot) => (
              <li key={slot.starts_at.toISOString()}>
                <Link
                  href={slotHref(slot)}
                  className="flex min-h-14 flex-col items-center justify-center rounded-lg border border-input bg-card px-2 py-2 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <time dateTime={slot.starts_at.toISOString()} className="text-lg font-semibold tabular-nums">
                    {formatTime(slot.starts_at)}
                  </time>
                  {(showBarber || showPrice) && (
                    <span className="max-w-full truncate text-sm text-muted-foreground">
                      {[showBarber && slot.barber_name, showPrice && formatPence(slot.price_pence)].filter(Boolean).join(", ")}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

/** Moves the two weeks on or back. */
export function OtherDates({ earlier, later }: { earlier?: string; later?: string }) {
  const style = "inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4";
  return (
    <p className="mt-6 flex justify-between gap-4">
      {earlier ? <Link href={earlier} className={style}>Earlier dates</Link> : <span />}
      {later && <Link href={later} className={style}>Later dates</Link>}
    </p>
  );
}
