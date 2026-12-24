import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { cookieOptions } from "@/auth/cookie-options";
import { env } from "@/env";

/**
 * Keeps a staff login fresh. This is not the security check: every staff page
 * calls requireStaff(), and the database enforces access again.
 */
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const supabase = createServerClient(env.SUPABASE_URL, env.SUPABASE_PUBLISHABLE_KEY, {
    cookieOptions,
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(toSet, headers) {
        for (const { name, value } of toSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of toSet) response.cookies.set(name, value, options);
        for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
      },
    },
  });
  await supabase.auth.getClaims();
  return response;
}

export const config = {
  matcher: ["/", "/login", "/today/:path*", "/dashboard/:path*", "/settings/:path*", "/availability", "/bookings/:path*", "/inbox/:path*", "/waitlist", "/clients/:path*", "/results"],
};
