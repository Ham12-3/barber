import { randomUUID } from "node:crypto";
import type { TransactionSql } from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "@/db/connection";
import { asJob, asStaff, asVisitor } from "@/db/context";
import {
  admin, at, bookingRow, BROKEN_LINK, createShop, DENIED, failure, fillEveryTable, shopTables, type TestShop,
} from "./fixtures";

let mine: TestShop;
let theirs: TestShop;
let theirRows: Awaited<ReturnType<typeof fillEveryTable>>;
let tables: string[];

beforeAll(async () => {
  [mine, theirs] = await Promise.all([createShop(), createShop()]);
  [, theirRows] = await Promise.all([fillEveryTable(mine), fillEveryTable(theirs)]);
  tables = await shopTables();
});

afterAll(async () => {
  await Promise.all([mine.remove(), theirs.remove()]);
  await Promise.all([admin.end(), pool().end()]);
});

type Entry = <T>(work: (tx: TransactionSql) => Promise<T>) => Promise<T>;

const people: { name: string; enter: Entry; sees: number }[] = [
  { name: "an owner", enter: (work) => asStaff(mine.owner, work), sees: 20 },
  { name: "a barber", enter: (work) => asStaff(mine.barberUsers[0], work), sees: 8 },
  { name: "a visitor", enter: (work) => asVisitor(mine.id, work), sees: 20 },
  { name: "a job", enter: (work) => asJob(mine.id, work), sees: 20 },
];

describe("reading another shop's data", () => {
  it("starts with rows from the other shop in every table", async () => {
    for (const table of tables) {
      const column = table === "shops" ? "id" : "shop_id";
      const rows = await admin`select 1 from app.${admin(table)} where ${admin(column)} = ${theirs.id}`;
      expect(rows.length, table).toBeGreaterThan(0);
    }
  });

  it.each(people)("$name sees only their own shop in every table", async ({ enter, sees }) => {
    let visible = 0;
    for (const table of tables) {
      const column = table === "shops" ? "id" : "shop_id";
      let shops: string[] = [];
      const error = await failure(async () => {
        const rows = await enter((tx) => tx<{ shop: string }[]>`
          select distinct ${tx(column)} as shop from app.${tx(table)}`);
        shops = rows.map((row) => row.shop);
      });
      if (error) expect(error.code, table).toBe(DENIED);
      expect(shops.filter((shop) => shop !== mine.id), table).toEqual([]);
      if (shops.includes(mine.id)) visible += 1;
    }
    // Guards against passing only because everything was refused.
    expect(visible).toBeGreaterThanOrEqual(sees);
  });

  it("shows nothing to a stranger with a login but no shop", async () => {
    const rows = await asStaff(randomUUID(), (tx) => tx`select id from app.shops`);
    expect(rows).toHaveLength(0);
  });

  it("shows nothing to a visitor when no shop was chosen", async () => {
    const rows = await pool().begin(async (tx) => {
      await tx`set local role shop_visitor`;
      return tx`select id from app.bookings`;
    });
    expect(rows).toHaveLength(0);
  });
});

describe("changing another shop's data", () => {
  it.each([people[0]!, people[2]!, people[3]!])("$name cannot change their bookings", async ({ enter }) => {
    const changed = await enter(
      (tx) => tx`update app.bookings set name_on_booking = 'Changed' where shop_id = ${theirs.id} returning id`,
    );
    expect(changed).toHaveLength(0);
  });

  it.each([people[0]!, people[2]!, people[3]!])("$name cannot add a booking to their shop", async ({ enter }) => {
    const error = await failure(() =>
      enter((tx) => tx`insert into app.bookings ${tx(bookingRow(theirs, "12:00", "12:30"))}`),
    );
    expect(error?.code).toBe(DENIED);
  });

  it("cannot move a booking into another shop", async () => {
    const error = await failure(() =>
      asStaff(mine.owner, (tx) => tx`update app.bookings set shop_id = ${theirs.id}`),
    );
    expect(error?.code).toBe(DENIED);
  });

  it.each(["client_id", "barber_id", "service_id"] as const)(
    "cannot use another shop's %s, even with full rights",
    async (column) => {
      const other = { client_id: theirs.client, barber_id: theirs.barbers[0], service_id: theirs.service }[column];
      const error = await failure(
        () => admin`insert into app.bookings ${admin(bookingRow(mine, "13:00", "13:30", { [column]: other }))}`,
      );
      expect(error?.code).toBe(BROKEN_LINK);
    },
  );
});

describe("limits inside a shop", () => {
  const barber: Entry = (work) => asStaff(mine.barberUsers[0], work);

  it("shows a barber only their own bookings", async () => {
    const rows = await barber((tx) => tx<{ barber_id: string }[]>`select distinct barber_id from app.bookings`);
    expect(rows.map((row) => row.barber_id)).toEqual([mine.barbers[0]]);
  });

  it.each(["clients", "client_channels", "conversations", "messages", "outbound_messages", "consent_records"])(
    "shows a barber nothing from %s, where contact details live",
    async (table) => {
      expect(await barber((tx) => tx`select 1 from app.${tx(table)}`)).toHaveLength(0);
    },
  );

  it("stops a barber changing a booking or a price", async () => {
    expect(await barber((tx) => tx`update app.bookings set price_pence = 0 returning id`)).toHaveLength(0);
    expect(await barber((tx) => tx`update app.services set price_pence = 0 returning id`)).toHaveLength(0);
  });

  it("stops a barber making themselves an owner", async () => {
    const error = await failure(() => barber((tx) => tx`update app.shop_members set role = 'owner'`));
    expect(error?.code).toBe(DENIED);
  });

  it("never shows one-time codes to staff", async () => {
    const error = await failure(() => asStaff(mine.owner, (tx) => tx`select * from app.verification_codes`));
    expect(error?.code).toBe(DENIED);
  });

  it.each(["services", "shops", "working_hours", "barber_services"])("stops a visitor changing %s", async (table) => {
    const error = await failure(() => asVisitor(mine.id, (tx) => tx`delete from app.${tx(table)}`));
    expect(error?.code).toBe(DENIED);
  });

  it("stops a visitor changing a client's saved details", async () => {
    const error = await failure(() =>
      asVisitor(mine.id, (tx) => tx`update app.clients set email = 'attacker@example.com'`),
    );
    expect(error?.code).toBe(DENIED);
  });

  it.each(["consent_records", "audit_log"])("never lets %s be rewritten", async (table) => {
    for (const { enter } of people) {
      const error = await failure(() => enter((tx) => tx`delete from app.${tx(table)}`));
      expect(error?.code).toBe(DENIED);
    }
  });
});

describe("shared connections", () => {
  it("forgets the role and shop when a transaction ends", async () => {
    await Promise.all(Array.from({ length: 10 }, () => asVisitor(mine.id, (tx) => tx`select 1`)));
    const checks = await Promise.all(
      Array.from({ length: 10 }, () => pool()<{ role: string; shop: string | null }[]>`
        select current_user as role, nullif(current_setting('app.shop_id', true), '') as shop`),
    );
    for (const [row] of checks) expect(row).toEqual({ role: "app_login", shop: null });
  });

  it("keeps two shops apart when their requests run together", async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, async (_, index) => {
        const shop = index % 2 ? mine : theirs;
        const rows = await asVisitor(shop.id, (tx) => tx<{ shop_id: string }[]>`select shop_id from app.bookings`);
        return rows.length > 0 && rows.every((row) => row.shop_id === shop.id);
      }),
    );
    expect(results.every(Boolean)).toBe(true);
  });

  it("rejects a user or shop id that is not an id", async () => {
    await expect(asStaff("' or true --", (tx) => tx`select 1`)).rejects.toThrow();
    await expect(asVisitor("", (tx) => tx`select 1`)).rejects.toThrow();
  });

  it("has the other shop's data unchanged at the end", async () => {
    const [row] = await admin`select name_on_booking, starts_at from app.bookings where id = ${theirRows.booking}`;
    expect(row).toEqual({ name_on_booking: "Test Client", starts_at: at("09:00") });
  });
});
