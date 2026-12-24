import { notFound } from "next/navigation";
import { cache } from "react";
import { findPublicShop } from "@/services/public-shop";

/** The shop in the web address, or the "not found" page. */
export const requireShop = cache(async (slug: string) => (await findPublicShop(slug)) ?? notFound());
