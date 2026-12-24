import type { ReactNode } from "react";
import { formatDate, formatTime, londonDate } from "@/core/time";

/** Whole days read as dates. Anything else shows its times too. */
export function describeTimeOff(startsAt: Date, endsAt: Date): string {
  const midnight = (at: Date) => formatTime(at) === "00:00";
  const lastMoment = new Date(endsAt.getTime() - 1);
  const [first, last] = [formatDate(startsAt), formatDate(lastMoment)];
  if (midnight(endsAt)) {
    const from = midnight(startsAt) ? first : `${first} from ${formatTime(startsAt)}`;
    return londonDate(startsAt) === londonDate(lastMoment) ? from : `${from} to ${last}`;
  }
  return `${first}, ${formatTime(startsAt)} to ${formatTime(endsAt)}`;
}

export function TimeOffRow({ startsAt, endsAt, reason, children }: {
  startsAt: Date; endsAt: Date; reason: string; children?: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-3 rounded-lg border bg-card p-4">
      <div className="min-w-0">
        <p className="font-medium">{describeTimeOff(startsAt, endsAt)}</p>
        {reason && <p className="text-sm break-words text-muted-foreground">{reason}</p>}
      </div>
      {children}
    </li>
  );
}
