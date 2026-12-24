"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const pages = [
  { href: "/dashboard", label: "Today" },
  { href: "/availability", label: "Free times" },
  { href: "/settings", label: "Settings" },
];

export function OwnerNav() {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="border-b">
      <ul className="-mx-3 flex">
        {pages.map(({ href, label }) => {
          const current = path === href || path.startsWith(`${href}/`);
          return (
            <li key={href}>
              <Link
                href={href} aria-current={current ? "page" : undefined}
                className="flex min-h-12 items-center border-b-3 border-transparent px-3 font-medium text-muted-foreground aria-[current=page]:border-primary aria-[current=page]:text-foreground"
              >
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
