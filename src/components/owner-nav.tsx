"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const pages = [
  { href: "/dashboard", label: "Diary" },
  { href: "/inbox", label: "Inbox" },
  { href: "/availability", label: "Free times" },
  { href: "/settings", label: "Settings" },
];

/** Shows how many chats are waiting for a person. */
export function OwnerNav({ waiting }: { waiting: number }) {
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
                {href === "/inbox" && waiting > 0 && (
                  <span className="ml-2 grid h-6 min-w-6 place-items-center rounded-full bg-primary px-1.5 text-sm text-primary-foreground tabular-nums">
                    {waiting}<span className="sr-only"> waiting</span>
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
