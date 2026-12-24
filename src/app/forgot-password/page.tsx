import type { Metadata } from "next";
import { requestReset } from "@/auth/password-actions";
import { ActionForm, Field } from "@/components/action-form";
import { PageHeading } from "@/components/page-heading";

export const metadata: Metadata = { title: "Forgotten password" };

export default function ForgotPasswordPage() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-sm flex-col justify-center px-5 py-10">
      <PageHeading title="Forgotten your password?" back={{ href: "/login", label: "Sign in" }}>
        We&apos;ll email you a link to choose a new one.
      </PageHeading>
      <ActionForm action={requestReset} submit="Send the link">
        <Field name="email" label="Email" type="email" autoComplete="username" required />
      </ActionForm>
    </main>
  );
}
