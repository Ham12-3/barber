import { signOut } from "@/auth/actions";
import { requireStaff } from "@/auth/session";
import { OwnerNav } from "@/components/owner-nav";
import { Button } from "@/components/ui/button";

export default async function StaffLayout({ children }: LayoutProps<"/">) {
  const staff = await requireStaff();
  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-16">
      <header className="flex items-center justify-between gap-4 border-b py-4">
        <div className="min-w-0">
          <p className="truncate font-semibold">{staff.shop_name}</p>
          <p className="truncate text-sm text-muted-foreground">
            {staff.role === "owner" ? "Owner" : staff.barber_name}
          </p>
        </div>
        <form action={signOut}>
          <Button type="submit" variant="outline">Sign out</Button>
        </form>
      </header>
      {staff.role === "owner" && <OwnerNav />}
      {children}
    </div>
  );
}
