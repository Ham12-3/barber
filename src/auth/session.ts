import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { z } from "zod";
import { getMembership, type Membership } from "@/services/staff";
import { authClient } from "./supabase";

export type Staff = Membership & { user_id: string };

/** The signed-in user's id, taken from a login token whose signature is checked. */
export const getUserId = cache(async (): Promise<string | null> => {
  const supabase = await authClient();
  const { data } = await supabase.auth.getClaims();
  const id = z.uuid().safeParse(data?.claims.sub);
  return id.success ? id.data : null;
});

/** Call at the top of every staff page and action. */
export const requireStaff = cache(async (): Promise<Staff> => {
  const userId = await getUserId();
  if (!userId) redirect("/login");
  const membership = await getMembership(userId);
  if (!membership) redirect("/no-shop");
  return { ...membership, user_id: userId };
});

export function homeFor(member: Pick<Membership, "role">) {
  return member.role === "owner" ? "/dashboard" : "/today";
}

export async function requireOwner(): Promise<Staff> {
  const staff = await requireStaff();
  if (staff.role !== "owner") redirect(homeFor(staff));
  return staff;
}
