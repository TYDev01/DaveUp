// Inviting people to an organization from a list, and reading that list from
// a spreadsheet (saved as CSV) or pasted text.
import { z } from "zod";
import type { AccessFeeDto } from "./access";

export const MEMBER_INVITE_DAYS = 30;
/** People in one list. */
export const MAX_INVITE_LIST = 500;
/** Invitations an organization can send in 24 hours, before and after DaveUp has verified it. */
export const INVITES_A_DAY = { unverified: 50, verified: 1000 } as const;

const Email = z.string().trim().toLowerCase().email().max(254);

export const InvitePersonSchema = z.object({
  email: Email,
  fullName: z.string().trim().max(120).optional(),
  department: z.string().trim().max(60).optional(),
});
export type InvitePerson = z.infer<typeof InvitePersonSchema>;

export const InviteListSchema = z.object({
  people: z.array(InvitePersonSchema).min(1, "Add at least one person").max(MAX_INVITE_LIST, `Invite at most ${MAX_INVITE_LIST} people at a time`),
  /** Only say what would happen: nothing is saved or sent. */
  check: z.boolean().default(false),
});

export const InviteTokenSchema = z.object({ token: z.string().min(10).max(200) });

export type InviteSkip = "member" | "waiting" | "invited" | "declined" | "limit";
export const INVITE_SKIP_TEXT: Record<InviteSkip, string> = {
  member: "Already a member",
  waiting: "Already waiting for approval",
  invited: "Already invited",
  declined: "Asked not to be invited again",
  limit: "Over today's limit",
};

export interface InviteListResultDto {
  /** Sent, or with `check`, how many would be. */
  invited: number;
  skipped: { email: string; why: InviteSkip }[];
}

export interface MemberInviteDto {
  id: string;
  email: string;
  fullName: string | null;
  department: string | null;
  state: "sending" | "sent" | "failed" | "expired";
  invitedAt: string;
  expiresAt: string;
}

export interface MemberInvitesDto {
  waiting: MemberInviteDto[];
  /** Invitations still allowed in this 24 hours. */
  leftToday: number;
}

export interface InviteLookupDto {
  churchName: string;
  churchCity: string;
  /** Who it was sent to, partly hidden. */
  sentTo: string;
  /** This account's verified email is the invited one: they become a member at once. Null when signed out. */
  forYou: boolean | null;
  /** Already a member (or waiting for approval) with this account. */
  membership: "approved" | "pending" | null;
  accessFee: AccessFeeDto | null;
}

// ---------- Reading a list ----------

/** Rows of a CSV (comma, semicolon or tab), with quoted cells. Empty rows are left out. */
export function csvRows(text: string): string[][] {
  const s = text.replace(/^\uFEFF/, "");
  const first = s.split(/\r?\n/).find((l) => l.trim()) ?? "";
  // One separator for the whole file, so "Obi, Ada" in a semicolon file stays one cell.
  const sep = [",", ";", "\t"].map((c) => [c, first.split(c).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endCell = () => (row.push(cell.trim()), (cell = ""));
  const endRow = () => {
    endCell();
    if (row.some(Boolean)) rows.push(row);
    row = [];
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (s[i + 1] === '"') (cell += '"'), i++;
      else quoted = false;
    } else if (ch === '"' && !cell.trim()) (quoted = true), (cell = "");
    else if (ch === sep) endCell();
    else if (ch === "\n") endRow();
    else if (ch !== "\r") cell += ch;
  }
  endRow();
  return rows;
}

const HEAD = {
  email: /^(e-?mail)( ?address)?$/i,
  name: /^(full ?name|name|member|member name)$/i,
  first: /^(first|given) ?name$/i,
  last: /^(last|family) ?name$|^surname$/i,
  department: /^(department|unit|program|programme|track|team)$/i,
};

export interface ReadList {
  people: InvitePerson[];
  /** Rows that could not be used, by their number in the list. */
  problems: { row: number; text: string; why: string }[];
  /** The same email more than once. */
  repeated: number;
}

/**
 * People from a CSV or pasted lines. With a header row, the columns are found
 * by name. Without one, the email is the cell that looks like one, the name
 * the first other cell and the department the next. "Ada Obi <ada@x.com>" works too.
 */
export function readInviteList(text: string): ReadList {
  const rows = csvRows(text);
  const head = rows[0] ?? [];
  const col = (re: RegExp) => head.findIndex((h) => re.test(h));
  const at = { email: col(HEAD.email), name: col(HEAD.name), first: col(HEAD.first), last: col(HEAD.last), department: col(HEAD.department) };
  const headed = at.email >= 0;
  const out: ReadList = { people: [], problems: [], repeated: 0 };
  const seen = new Set<string>();
  // "ada@x.com, ben@x.com" on one line is two people.
  const several = (r: string[]) => !headed && r.filter((c) => c.includes("@")).length > 1;
  const each = rows.flatMap((r, i) => (several(r) ? r.filter(Boolean).map((c) => ({ r: [c], i })) : [{ r, i }]));
  each.forEach(({ r, i }) => {
    if (headed && i === 0) return;
    const get = (n: number) => (n >= 0 ? (r[n] ?? "") : "");
    let email = "";
    let name = "";
    let department = "";
    if (headed) {
      email = get(at.email);
      name = get(at.name) || [get(at.first), get(at.last)].filter(Boolean).join(" ");
      department = get(at.department);
    } else {
      const n = r.findIndex((c) => c.includes("@"));
      email = r[n] ?? "";
      const rest = r.filter((c, k) => k !== n && c && !/^[\d\s()+-]+$/.test(c));
      name = rest[0] ?? "";
      department = rest[1] ?? "";
    }
    const angled = /^(.*)<([^<>]+)>$/.exec(email);
    if (angled) {
      email = angled[2]!;
      name ||= angled[1]!.trim();
    }
    const ok = Email.safeParse(email);
    if (!ok.success) {
      out.problems.push({ row: i + 1, text: r.filter(Boolean).join(", ").slice(0, 80), why: email ? "The email is not right" : "No email" });
      return;
    }
    if (seen.has(ok.data)) return void out.repeated++;
    seen.add(ok.data);
    out.people.push({ email: ok.data, ...(name ? { fullName: name.slice(0, 120) } : {}), ...(department ? { department: department.slice(0, 60) } : {}) });
  });
  return out;
}
