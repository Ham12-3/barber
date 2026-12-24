import { afterAll, describe, expect, it } from "vitest";
import { pool } from "@/db/connection";
import { admin, DENIED, failure } from "./fixtures";

// These read the live database, so a future table or function that forgets a
// rule fails here without anyone having to remember to test it.

afterAll(async () => {
  await Promise.all([admin.end(), pool().end()]);
});

describe("database rules", () => {
  it("has row level security and at least one policy on every table", async () => {
    const unprotected = await admin`
      select c.relname from pg_class c
      where c.relnamespace = 'app'::regnamespace and c.relkind in ('r', 'p', 'v', 'm')
        and (not c.relrowsecurity or not exists (select 1 from pg_policy p where p.polrelid = c.oid))`;
    expect([...unprotected]).toEqual([]);
  });

  it("has a shop_id on every table except shops", async () => {
    const missing = await admin`
      select t.tablename from pg_tables t
      where t.schemaname = 'app' and t.tablename <> 'shops' and not exists (
        select 1 from information_schema.columns c
        where c.table_schema = 'app' and c.table_name = t.tablename and c.column_name = 'shop_id')`;
    expect([...missing]).toEqual([]);
  });

  it("includes shop_id in every link between shop-owned tables", async () => {
    const loose = await admin`
      select conrelid::regclass::text as source, confrelid::regclass::text as target
      from pg_constraint con
      where contype = 'f' and connamespace = 'app'::regnamespace
        and confrelid not in ('app.shops'::regclass, 'auth.users'::regclass)
        and not exists (
          select 1 from pg_attribute a
          where a.attrelid = con.conrelid and a.attnum = any (con.conkey) and a.attname = 'shop_id')`;
    expect([...loose]).toEqual([]);
  });

  it("uses only roles that cannot bypass row level security", async () => {
    const roles = await admin<{ rolname: string; rolsuper: boolean; rolbypassrls: boolean; rolinherit: boolean }[]>`
      select rolname, rolsuper, rolbypassrls, rolinherit from pg_roles
      where rolname in ('app_login', 'authenticated', 'shop_visitor', 'job_runner')`;
    expect(roles).toHaveLength(4);
    expect(roles.filter((role) => role.rolsuper || role.rolbypassrls)).toEqual([]);
    expect(roles.find((role) => role.rolname === "app_login")?.rolinherit).toBe(false);
  });

  it("lets nobody run app functions by default", async () => {
    const open = await admin`
      select p.proname from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as acl
      where p.pronamespace = 'app'::regnamespace and acl.grantee = 0`;
    expect([...open]).toEqual([]);
  });

  it("keeps Supabase's public API roles out of the schema", async () => {
    const [access] = await admin`
      select has_schema_privilege('anon', 'app', 'usage') as anon,
             has_schema_privilege('service_role', 'app', 'usage') as service_role`;
    expect(access).toEqual({ anon: false, service_role: false });
  });

  it("gives the app's own login no access until a role is chosen", async () => {
    expect((await failure(() => pool()`select * from app.shops`))?.code).toBe(DENIED);
  });
});
