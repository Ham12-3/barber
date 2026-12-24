import type { Metadata } from "next";
import Link from "next/link";
import { z } from "zod";
import { setPassword } from "@/auth/password-actions";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeading } from "@/components/page-heading";

// The address holds a one-time token, so it is never passed on to other sites.
export const metadata: Metadata = { title: "Choose a password", referrer: "no-referrer", robots: { index: false } };

const link = z.object({ type: z.enum(["invite", "recovery"]), token: z.string().regex(/^[\w-]{1,200}$/) });

export default async function SetPasswordPage({ searchParams }: PageProps<"/set-password">) {
  const asked = link.safeParse(await searchParams);
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center px-5 py-10">
      <PageHeading title="Choose a password">
        {asked.success ? "You'll use it with your email address to sign in." : "This link isn't complete. Open it again from your email, or ask for a new one."}
      </PageHeading>
      {asked.success && (
        <ActionForm action={setPassword} submit="Save and sign in">
          <input type="hidden" name="type" value={asked.data.type} />
          <input type="hidden" name="token" value={asked.data.token} />
          <Field name="password" label="New password" type="password" autoComplete="new-password" hint="At least 12 characters." required minLength={12} />
        </ActionForm>
      )}
      <Link href="/forgot-password" className="mt-8 inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-4">
        Ask for a new link
      </Link>
    </main>
  );
}
