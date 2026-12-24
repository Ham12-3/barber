import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { signOut } from "@/auth/actions";
import { getUserId } from "@/auth/session";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "No shop yet" };

export default async function NoShopPage() {
  if (!(await getUserId())) redirect("/login");
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-5 px-5">
      <h1 className="text-3xl font-semibold tracking-tight">You&apos;re not in a shop yet</h1>
      <p className="text-muted-foreground">
        Your login works, but it isn&apos;t linked to a shop. Ask your shop owner to add you.
      </p>
      <form action={signOut}>
        <Button type="submit" variant="outline">Sign out</Button>
      </form>
    </main>
  );
}
