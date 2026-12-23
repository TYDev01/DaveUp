// The Postgres programs the backup uses, and a throwaway server to test on.
import { execFile } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { promisify } from "node:util";
import pg from "pg";

const run = promisify(execFile);

/** On the PATH, or where Debian and Ubuntu keep them (newest version first). */
function program(name: string): string {
  const debian = "/usr/lib/postgresql";
  const versions = existsSync(debian) ? readdirSync(debian).sort((a, b) => Number(b) - Number(a)).map((v) => join(debian, v, "bin")) : [];
  const found = [...(process.env.PATH ?? "").split(delimiter), ...versions].map((d) => join(d, name)).find((p) => existsSync(p));
  if (!found) throw new Error(`${name} is not installed. Run this in the backup image (infra/backup/Dockerfile).`);
  return found;
}

/** The connection as settings, so the password is never on a command line. */
function pgEnv(url: string): NodeJS.ProcessEnv {
  const u = new URL(url);
  const q = (k: string) => u.searchParams.get(k) ?? undefined;
  const env: Record<string, string | undefined> = {
    PATH: process.env.PATH,
    LC_ALL: "C",
    PGHOST: q("host") ?? u.hostname.replace(/^\[|\]$/g, ""),
    PGPORT: u.port || "5432",
    PGUSER: decodeURIComponent(u.username),
    PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)),
    PGSSLMODE: q("sslmode"),
  };
  return Object.fromEntries(Object.entries(env).filter(([, v]) => v)) as NodeJS.ProcessEnv;
}

export type Counts = Record<string, number>;

/** How many rows every table has. */
export async function countRows(c: pg.Client): Promise<Counts> {
  const { rows } = await c.query<{ t: string }>(`
    select format('%I.%I', n.nspname, c.relname) as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and n.nspname !~ '^pg_' and n.nspname <> 'information_schema' order by 1`);
  const out: Counts = {};
  for (const { t } of rows) out[t] = Number((await c.query<{ n: string }>(`select count(*) as n from ${t}`)).rows[0]!.n);
  return out;
}

export interface Dumped {
  counts: Counts;
  roles: string[];
}

/** Copy the whole database to a file, and count its rows at that same moment. */
export async function dump(url: string, file: string): Promise<Dumped> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    await c.query("set statement_timeout = 0; set idle_in_transaction_session_timeout = 0");
    await c.query("begin isolation level repeatable read read only");
    const snapshot = (await c.query<{ s: string }>("select pg_export_snapshot() as s")).rows[0]!.s;
    await run(program("pg_dump"), ["--format=custom", "--no-password", `--snapshot=${snapshot}`, `--file=${file}`], { env: pgEnv(url) });
    const counts = await countRows(c);
    const roles = (await c.query<{ rolname: string }>("select rolname from pg_roles where rolname !~ '^pg_'")).rows.map((r) => r.rolname);
    return { counts, roles };
  } finally {
    await c.end();
  }
}

/** Load a copy into an empty database. Returns what went wrong, if anything. */
export async function load(url: string, file: string): Promise<string[]> {
  const env = pgEnv(url);
  try {
    await run(program("pg_restore"), ["--no-owner", "--no-password", `--dbname=${env.PGDATABASE}`, file], { env, maxBuffer: 50_000_000 });
    return [];
  } catch (err) {
    const said = String((err as { stderr?: string }).stderr ?? "");
    const errors = said.split("\n").filter((l) => /error:/.test(l) && !/errors ignored/.test(l));
    // A setting newer copies ask for that older servers do not have. Harmless.
    const real = errors.filter((l) => !/unrecognized configuration parameter "transaction_timeout"/.test(l));
    if (errors.length) return real;
    return [said.trim() || (err as Error).message];
  }
}

/** A Postgres of its own in `dir`, reachable only from there, for as long as `fn` runs. */
export async function throwaway<T>(dir: string, roles: string[], fn: (url: string) => Promise<T>): Promise<T> {
  const data = join(dir, "pg");
  const env = { PATH: process.env.PATH, LC_ALL: "C" } as unknown as NodeJS.ProcessEnv;
  await mkdir(join(dir, "s"), { mode: 0o700 });
  await run(program("initdb"), ["-D", data, "-U", "backup_check", "--auth=trust", "--encoding=UTF8", "--locale=C", "--no-sync"], { env });
  const ctl = program("pg_ctl");
  // Its output goes to a file: otherwise the server keeps our pipe open and this never returns.
  await run(ctl, ["-D", data, "-w", "-l", join(dir, "pg.log"), "-o", `-c listen_addresses='' -k ${join(dir, "s")} -c fsync=off -c max_locks_per_transaction=512`, "start"], { env });
  try {
    const url = `postgres://backup_check@localhost/postgres?host=${encodeURIComponent(join(dir, "s"))}`;
    const c = new pg.Client({ connectionString: url });
    await c.connect();
    for (const r of roles) if (r !== "backup_check") await c.query(`create role ${c.escapeIdentifier(r)}`);
    await c.end();
    return await fn(url);
  } finally {
    await run(ctl, ["-D", data, "-m", "immediate", "-w", "stop"], { env }).catch(() => {});
  }
}

export async function withClient<T>(url: string, fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}
