import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="flex flex-col items-start gap-4 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">We can&apos;t find that</h1>
      <p className="text-muted-foreground">It may have been removed, or the link may be wrong.</p>
      <Button asChild><Link href="/">Go to today</Link></Button>
    </main>
  );
}
