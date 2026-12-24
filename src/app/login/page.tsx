import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getUserId, homeFor } from "@/auth/session";
import { getMembership } from "@/services/staff";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage() {
  const userId = await getUserId();
  if (userId) {
    const membership = await getMembership(userId);
    redirect(membership ? homeFor(membership) : "/no-shop");
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center gap-8 px-5 py-10">
      <header>
        <p className="text-lg font-semibold text-primary">ChairFull</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Staff sign in</h1>
      </header>
      <LoginForm />
      <Link href="/forgot-password" className="inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4">
        Forgotten your password?
      </Link>
      <p className="text-sm text-muted-foreground">
        No login yet? Ask your shop owner to add you.
      </p>
    </main>
  );
}
