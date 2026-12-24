import type { Metadata } from "next";

export const metadata: Metadata = { title: "Not found" };

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-3 px-5">
      <h1 className="text-3xl font-semibold tracking-tight">We can&apos;t find that page</h1>
      <p className="text-muted-foreground">The link may be wrong or out of date. Check it, or contact the shop.</p>
    </main>
  );
}
