import type { ReactNode } from "react";

/** An empty state, or something worth knowing. */
export function Notice({ children, strong }: { children: ReactNode; strong?: boolean }) {
  return (
    <p className={strong
      ? "mb-6 rounded-lg border-2 border-primary bg-card p-4 font-medium"
      : "rounded-lg border border-dashed p-5 text-muted-foreground"}
    >
      {children}
    </p>
  );
}
