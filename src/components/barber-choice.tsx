import Link from "next/link";

/** One button for each barber. The current one is marked. */
export function BarberChoice({ people, current, href }: {
  /** Leave out the id for "Any barber". */
  people: { id?: string; name: string }[]; current?: string; href: (id?: string) => string;
}) {
  return (
    <nav aria-label="Choose a barber" className="mb-6">
      <ul className="flex flex-wrap gap-2">
        {people.map((person) => (
          <li key={person.id ?? "any"}>
            <Link
              href={href(person.id)} scroll={false}
              aria-current={person.id === current ? "true" : undefined}
              className="flex min-h-11 items-center rounded-full border border-input bg-card px-4 font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-[current=true]:border-primary aria-[current=true]:bg-primary aria-[current=true]:text-primary-foreground"
            >
              {person.name}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
