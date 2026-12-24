import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <main className="py-6" aria-busy="true">
      <p className="sr-only" role="status">Loading</p>
      <Skeleton className="h-9 w-40" />
      <div className="mt-6 flex flex-col gap-3">
        {[1, 2, 3, 4].map((row) => <Skeleton key={row} className="h-20 w-full" />)}
      </div>
    </main>
  );
}
