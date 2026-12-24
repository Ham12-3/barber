"use client";

import { Button } from "@/components/ui/button";

export function ErrorMessage({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-col items-start gap-4 px-4 py-10" role="alert">
      <h1 className="text-2xl font-semibold tracking-tight">We couldn&apos;t load this page</h1>
      <p className="text-muted-foreground">Your bookings are safe. Check your connection and try again.</p>
      <Button onClick={() => retry()}>Try again</Button>
    </main>
  );
}
