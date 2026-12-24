import Link from "next/link";
import { addDays, formatDate, londonInstant } from "@/core/time";

/** The day's name, with links to the days either side. */
export function DayNav({ base, date, today }: { base: string; date: string; today: string }) {
  const href = (day: string) => (day === today ? base : `${base}?date=${day}`);
  const style = "flex size-12 items-center justify-center rounded-lg border bg-card text-2xl outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50";
  return (
    <nav aria-label="Day" className="mb-6 flex items-center gap-3">
      <Link href={href(addDays(date, -1))} aria-label="Day before" className={style}>‹</Link>
      <p className="flex-1 text-center text-lg font-medium">
        {formatDate(londonInstant(date, 720))}
        {date !== today && <Link href={base} className="block text-base text-primary underline underline-offset-4">Back to today</Link>}
      </p>
      <Link href={href(addDays(date, 1))} aria-label="Day after" className={style}>›</Link>
    </nav>
  );
}
