"use client";

import { useActionState } from "react";
import { signIn, type LoginState } from "@/auth/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const start: LoginState = {};

export function LoginForm() {
  const [state, action, pending] = useActionState(signIn, start);
  const invalid = state.error ? true : undefined;

  return (
    <form action={action} className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email" name="email" type="email" autoComplete="username" required
          defaultValue={state.email} aria-invalid={invalid} aria-describedby="login-error"
        />
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor="password">Password</Label>
        <Input
          id="password" name="password" type="password" autoComplete="current-password" required
          aria-invalid={invalid} aria-describedby="login-error"
        />
      </div>
      <p id="login-error" role="alert" className="text-sm font-medium text-destructive empty:hidden">
        {state.error}
      </p>
      <Button type="submit" size="lg" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
