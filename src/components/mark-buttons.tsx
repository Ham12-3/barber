import { mark } from "@/app/(staff)/bookings/actions";
import { ActionForm } from "@/components/action-form";

/** The two things a barber says about a booking once it has started. */
export function MarkButtons({ bookingId, large }: { bookingId: string; large?: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <ActionForm action={mark.bind(null, bookingId, "completed")} submit="Done" large={large} />
      <ActionForm action={mark.bind(null, bookingId, "no_show")} submit="No-show" variant="outline" large={large} />
    </div>
  );
}
