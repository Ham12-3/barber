"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { getMembership } from "@/services/staff";
import { onBehalfOf } from "./admin";
import { homeFor } from "./session";
import { authClient } from "./supabase";
import { visitorAddress } from "./visitor-address";

const loginForm = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email()),
  password: z.string().min(1).max(200),
});

export type LoginState = { error?: string; email?: string };

export async function signIn(_previous: LoginState, form: FormData): Promise<LoginState> {
  const typed = form.get("email");
  const email = typeof typed === "string" ? typed.slice(0, 254) : "";
  const input = loginForm.safeParse({ email: typed, password: form.get("password") });
  if (!input.success) return { email, error: "Enter your email address and password." };

  const supabase = await authClient(onBehalfOf(await visitorAddress()));
  const { data, error } = await supabase.auth.signInWithPassword(input.data);
  if (error) {
    if (error.status === 429) return { email, error: "Too many attempts. Wait a few minutes, then try again." };
    if (error.code === "invalid_credentials") {
      return { email, error: "That email and password don't match. Check them and try again." };
    }
    console.error("Sign-in failed", { code: error.code, status: error.status });
    return { email, error: "We couldn't sign you in just now. Please try again in a moment." };
  }

  const membership = await getMembership(data.user.id);
  redirect(membership ? homeFor(membership) : "/no-shop");
}

export async function signOut() {
  const supabase = await authClient();
  // This device only. Signing out at the shop should not sign out your phone.
  await supabase.auth.signOut({ scope: "local" });
  redirect("/login");
}
