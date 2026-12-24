import { redirect } from "next/navigation";

// The chat page arrives here in phase 4. Until then, go straight to the form.
export default async function ShopPage({ params }: PageProps<"/s/[shopSlug]">) {
  redirect(`/s/${encodeURIComponent((await params).shopSlug)}/book`);
}
