import type { Metadata } from "next";
import { requireShop } from "./shop";

export async function generateMetadata({ params }: LayoutProps<"/s/[shopSlug]">): Promise<Metadata> {
  const shop = await requireShop((await params).shopSlug);
  return { title: { absolute: `Book at ${shop.name}` }, description: `Book an appointment at ${shop.name}.` };
}

export default async function ShopLayout({ children, params }: LayoutProps<"/s/[shopSlug]">) {
  const shop = await requireShop((await params).shopSlug);
  return (
    <div className="mx-auto w-full max-w-xl px-4 pb-16">
      <header className="border-b py-4">
        <p className="text-lg font-semibold">{shop.name}</p>
        {shop.address && <p className="text-sm text-muted-foreground">{shop.address}</p>}
      </header>
      {children}
    </div>
  );
}
