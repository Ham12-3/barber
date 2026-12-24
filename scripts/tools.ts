import { parseArgs } from "node:util";
import postgres from "postgres";

/**
 * Shared by the setup commands. They work on the hosted app with the settings
 * in .env.hosted, or on this computer with --local and .env.local. Both files
 * are ignored by git.
 */

/** Reads "--name value" pairs. Every option is needed unless it ends with "?". */
export function options<const Name extends string>(names: readonly Name[], usage: string) {
  try {
    const clean = names.map((name) => name.replace("?", ""));
    const { values, positionals } = parseArgs({
      options: { local: { type: "boolean" }, ...Object.fromEntries(clean.map((name) => [name, { type: "string" as const }])) },
      allowPositionals: true,
    });
    const given = values as Record<string, string | boolean | undefined>;
    const missing = names.filter((name) => !name.endsWith("?") && !given[name]);
    if (missing.length > 0) throw new Error(`Missing: ${missing.map((name) => `--${name}`).join(", ")}`);
    const local = given.local === true;
    process.loadEnvFile(local ? ".env.local" : ".env.hosted");
    return { local, positionals, get: (name: string) => (typeof given[name] === "string" ? given[name].trim() : "") };
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Something went wrong");
    console.error(`\nUsage: ${usage}`);
    process.exit(1);
  }
}

export function setting(name: string): string {
  const value = process.env[name];
  if (value) return value;
  console.error(`${name} is missing from the settings file. See docs/DEPLOY.md.`);
  process.exit(1);
}

/** The database's owner, who can add a shop. The app itself never can. */
export function adminDatabase(local: boolean) {
  const url = setting(local ? "LOCAL_ADMIN_DATABASE_URL" : "ADMIN_DATABASE_URL");
  if (local && !["127.0.0.1", "localhost"].includes(new URL(url).hostname)) throw new Error("--local only works with a database on this computer");
  const ca = process.env.DATABASE_CA_CERT;
  return postgres(url, { max: 1, prepare: false, ssl: local ? false : ca ? { ca, rejectUnauthorized: true } : "require" });
}

/** Runs a command, and shows a problem in one line without any details of who. */
export async function run(work: () => Promise<void>) {
  try {
    await work();
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Something went wrong");
    process.exitCode = 1;
  }
}
