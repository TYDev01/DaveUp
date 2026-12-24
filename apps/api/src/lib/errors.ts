import type { ZodType, core, output } from "zod";

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const badRequest = (code: string, message: string) => new AppError(400, code, message);
export const unauthorized = (message = "Sign in to continue") => new AppError(401, "UNAUTHENTICATED", message);
export const forbidden = (message = "You do not have access to this") => new AppError(403, "FORBIDDEN", message);
export const notFound = (message = "Not found") => new AppError(404, "NOT_FOUND", message);
export const conflict = (code: string, message: string) => new AppError(409, code, message);
export const tooMany = (message: string) => new AppError(429, "RATE_LIMITED", message);

const typeName = (v: unknown) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isNaN(v) ? "nan" : typeof v);

/** What people read when a schema has no words of its own: Zod's are for programmers. */
function plainWords(i: core.$ZodRawIssue): string | undefined {
  switch (i.code) {
    case "invalid_type":
      if (i.input === undefined) return "Required";
      return i.expected === "int" ? "Must be a whole number" : `Expected ${i.expected === "record" ? "object" : i.expected}, received ${typeName(i.input)}`;
    case "too_small":
    case "too_big": {
      const small = i.code === "too_small";
      const n = String(small ? i.minimum : i.maximum);
      const words = small ? "at least" : "at most";
      if (i.origin === "string") return `Must be ${words} ${n} character${n === "1" ? "" : "s"}`;
      if (i.origin === "array") return `Must have ${words} ${n} item${n === "1" ? "" : "s"}`;
      return `Must be ${small ? (i.inclusive ? "at least" : "more than") : i.inclusive ? "at most" : "less than"} ${n}`;
    }
    case "invalid_format":
      return { uuid: "Invalid id", email: "Invalid email", url: "Invalid web address", datetime: "Invalid date and time", date: "Invalid date" }[i.format as string] ?? "Invalid";
    case "invalid_value":
      return i.input === undefined ? "Required" : "Not one of the choices";
    case "invalid_union":
      return "Invalid input";
    default:
      return undefined;
  }
}

export function parse<S extends ZodType>(schema: S, data: unknown): output<S> {
  const r = schema.safeParse(data, { error: plainWords });
  if (!r.success) {
    const first = r.error.issues[0];
    const where = first?.path.length ? `${first.path.join(".")}: ` : "";
    throw badRequest("VALIDATION", `${where}${first?.message ?? "Invalid input"}`);
  }
  return r.data;
}

/** Postgres unique-violation code. */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const e = err as { code?: string; constraint?: string };
  return e?.code === "23505" && (!constraint || e.constraint === constraint);
}
