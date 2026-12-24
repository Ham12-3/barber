import type { z } from "zod";

/** What a form action tells the screen. */
export type FormState = {
  status?: "saved" | "error";
  message?: string;
  errors?: Record<string, string>;
  /** Somewhere to go next, such as other free times. */
  links?: { href: string; label: string }[];
};

export const saved = (message = "Saved."): FormState => ({ status: "saved", message });
export const failed = (message: string): FormState => ({ status: "error", message });

/** The first problem with each field. */
export function invalid(error: z.ZodError): FormState {
  const errors: Record<string, string> = {};
  for (const issue of error.issues) errors[String(issue.path[0] ?? "form")] ??= issue.message;
  return { status: "error", message: errors.form ?? "Check the highlighted fields.", errors };
}
