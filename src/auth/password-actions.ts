"use server";

import { createClient } from "@supabase/supabase-js";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { failed, invalid, saved, type FormState } from "@/core/form-state";
import { env } from "@/env";
import { getMembership } from "@/services/staff";
import { onBehalfOf } from "./admin";
import { homeFor } from "./session";
import { authClient } from "./supabase";
import { visitorAddress } from "./visitor-address";

const resetForm = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("Enter your email address.")),
});

/** Says the same thing, equally quickly, whether or not the email has a login. */
export async function requestReset(_: FormState, form: FormData): Promise<FormState> {
  const input = resetForm.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  const { key, headers } = onBehalfOf(await visitorAddress());
  after(async () => {
    const { auth } = createClient(env.SUPABASE_URL, key, {
      global: { headers: headers ?? {} },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error } = await auth.resetPasswordForEmail(input.data.email);
    if (error) console.error("Password reset email failed", { code: error.code, status: error.status });
  });
  return saved("If that email has a login, a link is on its way. It lasts for an hour.");
}

const newPasswordForm = z.object({
  type: z.enum(["invite", "recovery"]),
  token: z.string().min(1).max(200),
  // Supabase Auth ignores anything past 72 bytes.
  password: z.string().min(12, "Use at least 12 characters.")
    .refine((value) => Buffer.byteLength(value) <= 72, "Use a shorter password."),
});

/** The link is only used up here, on a button press, never by opening the page. */
export async function setPassword(_: FormState, form: FormData): Promise<FormState> {
  const input = newPasswordForm.safeParse(Object.fromEntries(form));
  if (!input.success) return invalid(input.error);
  const { type, token, password } = input.data;

  const { auth } = await authClient(onBehalfOf(await visitorAddress()));
  const { data, error } = await auth.verifyOtp({ type, token_hash: token });
  if (error || !data.user) {
    return failed("This link has run out or has already been used. Ask for a new one below.");
  }
  const { error: refused } = await auth.updateUser({ password });
  if (refused && refused.code !== "same_password") {
    await auth.signOut({ scope: "local" });
    console.error("Password change failed", { code: refused.code, status: refused.status });
    return failed("That password couldn't be saved. Ask for a new link below, then try a different one.");
  }
  // Other devices are signed out too, at the latest when their current token
  // ends, which is within the hour.
  await auth.signOut({ scope: "others" });

  const membership = await getMembership(data.user.id);
  redirect(membership ? homeFor(membership) : "/no-shop");
}
