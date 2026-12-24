import Link from "next/link";
import type { ReactNode } from "react";

export function PageHeading({ title, back, children }: {
  title: string; back?: { href: string; label: string }; children?: ReactNode;
}) {
  return (
    <div className="mb-6">
      {back && (
        <Link href={back.href} className="-ml-1 inline-flex min-h-11 items-center px-1 font-medium text-primary underline-offset-4 hover:underline">
          ‹ {back.label}
        </Link>
      )}
      <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
      {children && <p className="mt-1 text-muted-foreground">{children}</p>}
    </div>
  );
}

export function Section({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  const id = title.toLowerCase().replace(/[^a-z]+/g, "-");
  return (
    <section aria-labelledby={id} className="mt-10 border-t pt-8">
      <h2 id={id} className="scroll-mt-4 text-xl font-semibold">{title}</h2>
      {intro && <p className="mt-1 text-muted-foreground">{intro}</p>}
      <div className="mt-5">{children}</div>
    </section>
  );
}

export function RowLink({ href, title, detail, aside }: { href: string; title: string; detail: string; aside?: string }) {
  return (
    <li>
      <Link href={href} className="flex min-h-18 items-center gap-4 rounded-lg border bg-card p-4 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-lg font-medium">{title}</span>
          <span className="block text-sm text-muted-foreground">{detail}</span>
        </span>
        {aside && <span className="shrink-0 tabular-nums">{aside}</span>}
        <span aria-hidden="true" className="text-xl text-muted-foreground">›</span>
      </Link>
    </li>
  );
}
