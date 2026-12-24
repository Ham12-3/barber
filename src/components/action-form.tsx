"use client";

import Link from "next/link";
import { createContext, startTransition, useActionState, useContext, useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { FormState } from "@/core/form-state";

const Errors = createContext<Record<string, string>>({});

type Props = {
  action: (previous: FormState, form: FormData) => Promise<FormState>;
  submit: string;
  children?: ReactNode;
  /** Empties the form after saving. For forms that add to a list. */
  resetOnSave?: boolean;
  /** Asks this before sending. */
  confirm?: string;
  variant?: ComponentProps<typeof Button>["variant"];
  /** Full width and taller, for the main button on a phone. */
  large?: boolean;
};

export function ActionForm({ action, submit, children, resetOnSave, confirm, variant, large }: Props) {
  const [state, send, pending] = useActionState(action, {});
  const form = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.status === "saved" && resetOnSave) form.current?.reset();
    if (state.errors) form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [state, resetOnSave]);

  return (
    <form
      ref={form}
      action={send}
      onSubmit={(event) => {
        // Sending it ourselves stops React clearing what was typed on an error.
        event.preventDefault();
        if (confirm && !window.confirm(confirm)) return;
        const data = new FormData(event.currentTarget);
        startTransition(() => send(data));
      }}
      className="flex flex-col gap-5"
    >
      <Errors value={state.errors ?? {}}>{children}</Errors>
      <div className="flex flex-col items-start">
        <Button type="submit" variant={variant} disabled={pending} size={large ? "lg" : "default"} className={large ? "w-full" : ""}>
          {pending ? "Saving…" : submit}
        </Button>
        <div aria-live="polite">
          {!pending && state.message && (
            <p className={`mt-3 text-sm font-medium whitespace-pre-line ${state.status === "error" ? "text-destructive" : "text-primary"}`}>
              {state.message}
            </p>
          )}
          {!pending && state.links && (
            <ul className="mt-3 flex flex-wrap gap-2">
              {state.links.map(({ href, label }) => (
                <li key={href}><Button asChild variant="outline"><Link href={href}>{label}</Link></Button></li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </form>
  );
}

export function useFieldError(name: string) {
  return useContext(Errors)[name];
}

type FieldProps = Omit<ComponentProps<"input">, "name" | "id"> & { name: string; label: string; hint?: string };

export function Field({ name, label, hint, className, ...input }: FieldProps) {
  const error = useFieldError(name);
  return (
    <div className={`flex flex-col gap-2 ${className ?? ""}`}>
      <Label htmlFor={name}>{label}</Label>
      <Input
        id={name} name={name} {...input}
        aria-invalid={error ? true : undefined} aria-describedby={`${name}-help`}
      />
      <p id={`${name}-help`} className="text-sm empty:hidden">
        {error ? <span className="font-medium text-destructive">{error}</span>
          : hint && <span className="text-muted-foreground">{hint}</span>}
      </p>
    </div>
  );
}

export function TextAreaField({
  name, label, ...textarea
}: Omit<ComponentProps<"textarea">, "name" | "id"> & { name: string; label: string }) {
  const error = useFieldError(name);
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={name}>{label}</Label>
      <textarea
        id={name} name={name} {...textarea}
        aria-invalid={error ? true : undefined} aria-describedby={`${name}-help`}
        className="w-full rounded-lg border border-input bg-card px-3 py-2.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-destructive"
      />
      <p id={`${name}-help`} className="text-sm font-medium text-destructive empty:hidden">{error}</p>
    </div>
  );
}

export function SelectField({
  name, label, options, ...select
}: Omit<ComponentProps<"select">, "name" | "id"> & {
  name: string; label: string; options: { value: string | number; label: string }[];
}) {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={name}>{label}</Label>
      <select
        id={name} name={name} {...select}
        className="h-11 w-full rounded-lg border border-input bg-card px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  );
}

export function CheckField({ label, className, ...input }: Omit<ComponentProps<"input">, "type"> & { label: string }) {
  return (
    <label className={`flex min-h-11 items-center gap-3 text-base ${className ?? ""}`}>
      <input type="checkbox" className="size-6 shrink-0 accent-primary" {...input} />
      {label}
    </label>
  );
}
