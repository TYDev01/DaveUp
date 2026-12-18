// DaveUp Community (migration 0036): Ideas, Help, Chat and What's new, for
// everyone signed in, across organizations.
//
// People agree to the community rules once before they post. Names show as
// first name and initial; staff answering as DaveUp show as DaveUp Support.
// Anyone can report something (POST /reports with a community_* target) or
// hide it for themselves. Staff with `mod` remove content and warn its author;
// `ideas` sets idea status and posts What's new; `tickets` or `mod` answer as
// DaveUp and verify answers. Removed content stays in the database but nobody
// sees it. Runs on the owner connection: Community crosses organizations.
import type { FastifyInstance } from "fastify";
import { sql, type RawBuilder } from "kysely";
import { z } from "zod";
import {
  CommunityAnswerSchema,
  ChatSchema,
  CommunityCommentSchema,
  HideSchema,
  IDEA_STATUS_LABEL,
  IdeaSchema,
  IdeaStatusSchema,
  MAX_OPEN_IDEAS,
  ModerateSchema,
  CommunityQuestionSchema,
  REPORT_REASON_LABEL,
  ReleaseSchema,
  staffCan,
  type CommunityAnswerDto,
  type ChatMessageDto,
  type CommunityAuthor,
  type CommunityCommentDto,
  type CommunityKind,
  type CommunityMeDto,
  type CommunityReportDto,
  type IdeaDetailDto,
  type IdeaDto,
  type CommunityQuestionDetailDto,
  type CommunityQuestionDto,
  type ReleaseDto,
  type ReportReason,
} from "@daveup/shared";
import { ownerDb } from "../db/pool";
import { audit } from "../lib/audit";
import { requireAuth, requireStaff, staffAccess } from "../lib/context";
import { badRequest, conflict, forbidden, notFound, parse } from "../lib/errors";
import { notify } from "../lib/notify";

const TABLE = {
  idea: "community_idea",
  comment: "community_idea_comment",
  question: "community_question",
  answer: "community_answer",
  chat: "community_chat",
} as const;
const KIND_WORD: Record<CommunityKind, string> = { idea: "an idea", comment: "a comment", question: "a question", answer: "an answer", chat: "a chat message" };
const IdParam = z.object({ id: z.string().uuid() });

/** "Chioma Okafor" → "Chioma O." */
export function shortName(full: string | null): string {
  const parts = (full ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "Someone";
  return parts.length === 1 ? parts[0]! : `${parts[0]} ${parts[parts.length - 1]![0]!.toUpperCase()}.`;
}
const authorOf = (authorId: string | null, name: string | null, asStaff = false): CommunityAuthor | null =>
  asStaff ? { name: "DaveUp Support", staff: true } : authorId ? { name: shortName(name), staff: false } : null;

/** Not hidden by this person. */
const shown = (kind: CommunityKind, me: string, col: RawBuilder<unknown>) =>
  sql<boolean>`not exists (select 1 from community_hidden h where h.person_id = ${me} and h.target_type = ${kind} and h.target_id = ${col})`;

/** Any of the words (3 letters or more) appears in the text. */
function search(q: string | undefined, text: RawBuilder<unknown>) {
  const words = [...new Set((q ?? "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3))].slice(0, 8);
  if (!words.length) return null;
  return sql<boolean>`(${sql.join(
    words.map((w) => sql`${text} ilike ${`%${w.replace(/[\\%_]/g, (m) => `\\${m}`)}%`}`),
    sql` or `,
  )})`;
}

async function flags(personId: string) {
  const staff = await staffAccess(personId);
  return { staff, answerAsStaff: staffCan(staff, "tickets", "mod"), mod: staffCan(staff, "mod"), ideas: staffCan(staff, "ideas") };
}

async function requireAgreed(personId: string) {
  const m = await ownerDb.selectFrom("community_member").select("person_id").where("person_id", "=", personId).executeTakeFirst();
  if (!m) throw conflict("RULES", "Agree to the community rules first");
}

/** At most `max` rows by this person in the last `ms`. */
async function limit(table: (typeof TABLE)[CommunityKind], personId: string, ms: number, max: number, message: string) {
  const r = await sql<{ n: number }>`select count(*)::int as n from ${sql.table(table)} where author_id = ${personId} and created_at > ${new Date(Date.now() - ms)}`.execute(ownerDb);
  if ((r.rows[0]?.n ?? 0) >= max) throw conflict("TOO_MANY", message);
}

// ---- Ideas ----

async function ideas(me: string, opts: { id?: string; sort?: "top" | "new"; q?: string; status?: string }): Promise<IdeaDto[]> {
  const where = [sql`i.removed_at is null`, shown("idea", me, sql`i.id`)];
  if (opts.id) where.push(sql`i.id = ${opts.id}`);
  if (opts.status) where.push(sql`i.status = ${opts.status}`);
  const s = search(opts.q, sql`(i.title || ' ' || i.body)`);
  if (s) where.push(s);
  const rows = await sql<{
    id: string;
    title: string;
    body: string;
    status: IdeaDto["status"];
    status_note: string | null;
    author_id: string | null;
    full_name: string | null;
    votes: number;
    voted: boolean;
    comments: number;
    created_at: Date;
  }>`
    select i.id, i.title, i.body, i.status, i.status_note, i.author_id, w.full_name, i.created_at,
      (select count(*) from community_idea_vote v where v.idea_id = i.id)::int as votes,
      exists (select 1 from community_idea_vote v where v.idea_id = i.id and v.person_id = ${me}) as voted,
      (select count(*) from community_idea_comment c where c.idea_id = i.id and c.removed_at is null)::int as comments
    from community_idea i left join person w on w.id = i.author_id
    where ${sql.join(where, sql` and `)}
    order by ${opts.sort === "new" ? sql`i.created_at desc` : sql`votes desc, i.created_at desc`}
    limit 100`.execute(ownerDb);
  return rows.rows.map((r) => ({
    id: r.id,
    title: r.title,
    body: r.body,
    status: r.status,
    statusNote: r.status_note,
    votes: r.votes,
    voted: r.voted,
    comments: r.comments,
    author: authorOf(r.author_id, r.full_name),
    mine: r.author_id === me,
    createdAt: r.created_at.toISOString(),
  }));
}

async function ideaDetail(me: string, id: string): Promise<IdeaDetailDto> {
  const [idea] = await ideas(me, { id });
  if (!idea) throw notFound("Idea not found");
  const comments = await ownerDb
    .selectFrom("community_idea_comment as c")
    .leftJoin("person as w", "w.id", "c.author_id")
    .select(["c.id", "c.body", "c.author_id", "c.created_at", "w.full_name"])
    .where("c.idea_id", "=", id)
    .where("c.removed_at", "is", null)
    .where(shown("comment", me, sql`c.id`))
    .orderBy("c.created_at")
    .limit(300)
    .execute();
  return {
    ...idea,
    commentList: comments.map((c): CommunityCommentDto => ({ id: c.id, body: c.body, author: authorOf(c.author_id, c.full_name), mine: c.author_id === me, createdAt: c.created_at.toISOString() })),
  };
}

// ---- Help ----

async function questions(me: string, opts: { id?: string; q?: string; solved?: boolean; unanswered?: boolean }): Promise<CommunityQuestionDto[]> {
  const where = [sql`q.removed_at is null`, shown("question", me, sql`q.id`)];
  if (opts.id) where.push(sql`q.id = ${opts.id}`);
  if (opts.solved) where.push(sql`q.solved_answer_id is not null`);
  if (opts.unanswered) where.push(sql`q.solved_answer_id is null and not exists (select 1 from community_answer a where a.question_id = q.id and a.removed_at is null and a.as_staff)`);
  const s = search(opts.q, sql`(q.title || ' ' || q.body)`);
  if (s) where.push(s);
  const rows = await sql<{ id: string; title: string; body: string; solved: boolean; author_id: string | null; full_name: string | null; answers: number; verified: boolean; created_at: Date }>`
    select q.id, q.title, q.body, q.solved_answer_id is not null as solved, q.author_id, w.full_name, q.created_at,
      (select count(*) from community_answer a where a.question_id = q.id and a.removed_at is null)::int as answers,
      exists (select 1 from community_answer a where a.question_id = q.id and a.removed_at is null and a.verified_at is not null) as verified
    from community_question q left join person w on w.id = q.author_id
    where ${sql.join(where, sql` and `)}
    order by q.created_at desc
    limit 100`.execute(ownerDb);
  return rows.rows.map((r) => ({
    id: r.id,
    title: r.title,
    body: r.body,
    solved: r.solved,
    answers: r.answers,
    verified: r.verified,
    author: authorOf(r.author_id, r.full_name),
    mine: r.author_id === me,
    createdAt: r.created_at.toISOString(),
  }));
}

async function questionDetail(me: string, id: string): Promise<CommunityQuestionDetailDto> {
  const [q] = await questions(me, { id });
  if (!q) throw notFound("Question not found");
  const solved = await ownerDb.selectFrom("community_question").select("solved_answer_id").where("id", "=", id).executeTakeFirstOrThrow();
  const answers = await ownerDb
    .selectFrom("community_answer as a")
    .leftJoin("person as w", "w.id", "a.author_id")
    .select(["a.id", "a.body", "a.author_id", "a.as_staff", "a.verified_at", "a.created_at", "w.full_name"])
    .where("a.question_id", "=", id)
    .where("a.removed_at", "is", null)
    .where(shown("answer", me, sql`a.id`))
    .orderBy("a.created_at")
    .limit(300)
    .execute();
  const list = answers.map(
    (a): CommunityAnswerDto => ({
      id: a.id,
      body: a.body,
      author: authorOf(a.author_id, a.full_name, a.as_staff),
      verified: !!a.verified_at,
      solution: a.id === solved.solved_answer_id,
      mine: a.author_id === me,
      createdAt: a.created_at.toISOString(),
    }),
  );
  // The solution first, then verified answers, then the rest in order.
  list.sort((x, y) => Number(y.solution) - Number(x.solution) || Number(y.verified) - Number(x.verified));
  return { ...q, answerList: list };
}

// ---- Chat ----

async function chat(me: string, before?: string): Promise<ChatMessageDto[]> {
  let q = ownerDb
    .selectFrom("community_chat as c")
    .leftJoin("person as w", "w.id", "c.author_id")
    .select(["c.id", "c.body", "c.author_id", "c.created_at", "w.full_name"])
    .where("c.removed_at", "is", null)
    .where(shown("chat", me, sql`c.id`))
    .orderBy("c.created_at", "desc")
    .limit(60);
  if (before) q = q.where("c.created_at", "<", new Date(before));
  const rows = await q.execute();
  return rows.reverse().map((c) => ({ id: c.id, body: c.body, author: authorOf(c.author_id, c.full_name), mine: c.author_id === me, createdAt: c.created_at.toISOString() }));
}

// ---- What's new ----

const releaseDto = (r: { id: string; title: string; new_items: string[]; improved_items: string[]; fixed_items: string[]; created_at: Date }): ReleaseDto => ({
  id: r.id,
  title: r.title,
  newItems: r.new_items,
  improvedItems: r.improved_items,
  fixedItems: r.fixed_items,
  createdAt: r.created_at.toISOString(),
});

// ---- Moderation ----

/** The words and author of a piece of Community content. */
export async function contentOf(kind: CommunityKind, id: string) {
  const t = TABLE[kind];
  const text = kind === "idea" || kind === "question" ? sql<string>`x.title || case when x.body <> '' then E'\\n' || x.body else '' end` : sql<string>`x.body`;
  const r = await sql<{ text: string; author_id: string | null; removed: boolean; parent: string | null }>`
    select ${text} as text, x.author_id, x.removed_at is not null as removed,
      ${kind === "comment" ? sql`x.idea_id` : kind === "answer" ? sql`x.question_id` : sql`null`}::uuid as parent
    from ${sql.table(t)} x where x.id = ${id}`.execute(ownerDb);
  return r.rows[0] ?? null;
}
const linkTo = (kind: CommunityKind, id: string, parent: string | null) =>
  kind === "idea" ? `/community/ideas/${id}` : kind === "comment" ? `/community/ideas/${parent}` : kind === "question" ? `/community/help/${id}` : kind === "answer" ? `/community/help/${parent}` : "/community?tab=chat";

async function setRemoved(kind: CommunityKind, id: string, by: string | null, removed: boolean) {
  const r = await sql<{ id: string }>`
    update ${sql.table(TABLE[kind])} set removed_at = ${removed ? new Date() : null}, removed_by = ${removed ? by : null}
    where id = ${id} returning id`.execute(ownerDb);
  if (!r.rows.length) throw notFound("Not found");
}

export async function communityRoutes(app: FastifyInstance): Promise<void> {
  app.get("/community/me", async (req): Promise<CommunityMeDto> => {
    const { personId } = requireAuth(req);
    const [m, f] = await Promise.all([ownerDb.selectFrom("community_member").select("person_id").where("person_id", "=", personId).executeTakeFirst(), flags(personId)]);
    return { agreed: !!m, canAnswerAsStaff: f.answerAsStaff, canModerate: f.mod, canSetStatus: f.ideas };
  });

  app.post("/community/agree", async (req): Promise<{ ok: true }> => {
    const { personId } = requireAuth(req);
    await ownerDb.insertInto("community_member").values({ person_id: personId }).onConflict((oc) => oc.column("person_id").doNothing()).execute();
    return { ok: true };
  });

  /** Hide something for yourself only. */
  app.post("/community/hide", async (req): Promise<{ ok: true }> => {
    const { personId } = requireAuth(req);
    const { kind, id } = parse(HideSchema, req.body);
    await ownerDb.insertInto("community_hidden").values({ person_id: personId, target_type: kind, target_id: id }).onConflict((oc) => oc.doNothing()).execute();
    return { ok: true };
  });

  /** Delete your own idea, comment, question, answer or chat message. */
  app.delete("/community/:kind/:id", async (req): Promise<{ ok: true }> => {
    const { personId } = requireAuth(req);
    const { kind, id } = parse(z.object({ kind: z.enum(["idea", "comment", "question", "answer", "chat"]), id: z.string().uuid() }), req.params);
    const c = await contentOf(kind, id);
    if (!c || c.removed) throw notFound("Not found");
    if (c.author_id !== personId) throw forbidden("You can only delete what you wrote");
    await setRemoved(kind, id, personId, true);
    return { ok: true };
  });

  // ---- Ideas ----

  app.get("/community/ideas", async (req) => {
    const { personId } = requireAuth(req);
    const q = parse(z.object({ sort: z.enum(["top", "new"]).default("top"), q: z.string().max(100).optional(), status: z.string().optional() }), req.query);
    return ideas(personId, q);
  });

  app.get("/community/ideas/:id", async (req) => ideaDetail(requireAuth(req).personId, parse(IdParam, req.params).id));

  app.post("/community/ideas", async (req, reply): Promise<IdeaDetailDto> => {
    const { personId } = requireAuth(req);
    await requireAgreed(personId);
    const b = parse(IdeaSchema, req.body);
    const open = await ownerDb
      .selectFrom("community_idea")
      .select(sql<number>`count(*)::int`.as("n"))
      .where("author_id", "=", personId)
      .where("status", "=", "under_review")
      .where("removed_at", "is", null)
      .executeTakeFirstOrThrow();
    if (open.n >= MAX_OPEN_IDEAS) throw conflict("OPEN_IDEAS", `You have ${MAX_OPEN_IDEAS} ideas waiting for review. Wait for a review first.`);
    const id = await ownerDb.transaction().execute(async (tx) => {
      const r = await tx.insertInto("community_idea").values({ author_id: personId, title: b.title, body: b.body }).returning("id").executeTakeFirstOrThrow();
      await tx.insertInto("community_idea_vote").values({ idea_id: r.id, person_id: personId }).execute();
      return r.id;
    });
    reply.code(201);
    return ideaDetail(personId, id);
  });

  app.put("/community/ideas/:id/vote", async (req): Promise<IdeaDto> => {
    const { personId } = requireAuth(req);
    await requireAgreed(personId);
    const { id } = parse(IdParam, req.params);
    const { on } = parse(z.object({ on: z.boolean() }), req.body);
    const idea = await ownerDb.selectFrom("community_idea").select("id").where("id", "=", id).where("removed_at", "is", null).executeTakeFirst();
    if (!idea) throw notFound("Idea not found");
    if (on) await ownerDb.insertInto("community_idea_vote").values({ idea_id: id, person_id: personId }).onConflict((oc) => oc.doNothing()).execute();
    else await ownerDb.deleteFrom("community_idea_vote").where("idea_id", "=", id).where("person_id", "=", personId).execute();
    return (await ideas(personId, { id }))[0]!;
  });

  app.post("/community/ideas/:id/comments", async (req, reply): Promise<IdeaDetailDto> => {
    const { personId } = requireAuth(req);
    await requireAgreed(personId);
    const { id } = parse(IdParam, req.params);
    const { body } = parse(CommunityCommentSchema, req.body);
    const idea = await ownerDb.selectFrom("community_idea").select("id").where("id", "=", id).where("removed_at", "is", null).executeTakeFirst();
    if (!idea) throw notFound("Idea not found");
    await limit(TABLE.comment, personId, 3_600_000, 20, "You have commented a lot in the last hour. Try again later.");
    await ownerDb.insertInto("community_idea_comment").values({ idea_id: id, author_id: personId, body }).execute();
    reply.code(201);
    return ideaDetail(personId, id);
  });

  // ---- Help ----

  app.get("/community/questions", async (req) => {
    const { personId } = requireAuth(req);
    const q = parse(z.object({ q: z.string().max(100).optional(), solved: z.coerce.boolean().optional() }), req.query);
    return questions(personId, q);
  });

  app.get("/community/questions/:id", async (req) => questionDetail(requireAuth(req).personId, parse(IdParam, req.params).id));

  app.post("/community/questions", async (req, reply): Promise<CommunityQuestionDetailDto> => {
    const { personId } = requireAuth(req);
    await requireAgreed(personId);
    const b = parse(CommunityQuestionSchema, req.body);
    await limit(TABLE.question, personId, 86_400_000, 5, "You have asked 5 questions today. Try again tomorrow.");
    const r = await ownerDb.insertInto("community_question").values({ author_id: personId, title: b.title, body: b.body }).returning("id").executeTakeFirstOrThrow();
    reply.code(201);
    return questionDetail(personId, r.id);
  });

  app.post("/community/questions/:id/answers", async (req, reply): Promise<CommunityQuestionDetailDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const b = parse(CommunityAnswerSchema, req.body);
    const f = await flags(personId);
    if (b.asStaff && !f.answerAsStaff) throw forbidden("Only DaveUp support staff answer as DaveUp");
    if (!b.asStaff) await requireAgreed(personId);
    const q = await ownerDb.selectFrom("community_question").select(["author_id", "title"]).where("id", "=", id).where("removed_at", "is", null).executeTakeFirst();
    if (!q) throw notFound("Question not found");
    await limit(TABLE.answer, personId, 3_600_000, 20, "You have answered a lot in the last hour. Try again later.");
    await ownerDb.transaction().execute(async (tx) => {
      const a = await tx
        .insertInto("community_answer")
        .values({ question_id: id, author_id: personId, body: b.body, as_staff: b.asStaff, ...(b.asStaff ? { verified_at: new Date(), verified_by: personId } : {}) })
        .returning("id")
        .executeTakeFirstOrThrow();
      if (b.asStaff) await audit(tx, { churchId: null, actorId: personId, action: "staff.community_answered", targetType: "community_question", targetId: id, data: { answerId: a.id } });
      if (q.author_id && q.author_id !== personId) await notify(tx, null, [q.author_id], "community.answer", { title: q.title, questionId: id, staff: b.asStaff });
    });
    reply.code(201);
    return questionDetail(personId, id);
  });

  /** The asker (or DaveUp support) marks the answer that solved it, or clears it. */
  app.put("/community/answers/:id/solution", async (req): Promise<CommunityQuestionDetailDto> => {
    const { personId } = requireAuth(req);
    const { id } = parse(IdParam, req.params);
    const { on } = parse(z.object({ on: z.boolean() }), req.body);
    const a = await ownerDb
      .selectFrom("community_answer as a")
      .innerJoin("community_question as q", "q.id", "a.question_id")
      .select(["a.question_id", "q.author_id", "q.solved_answer_id"])
      .where("a.id", "=", id)
      .where("a.removed_at", "is", null)
      .where("q.removed_at", "is", null)
      .executeTakeFirst();
    if (!a) throw notFound("Answer not found");
    if (a.author_id !== personId && !(await flags(personId)).answerAsStaff) throw forbidden("Only the person who asked can mark the solution");
    if (on || a.solved_answer_id === id) await ownerDb.updateTable("community_question").set({ solved_answer_id: on ? id : null }).where("id", "=", a.question_id).execute();
    return questionDetail(personId, a.question_id);
  });

  // ---- Chat ----

  app.get("/community/chat", async (req) => {
    const { personId } = requireAuth(req);
    const { before } = parse(z.object({ before: z.string().datetime({ offset: true }).optional() }), req.query);
    return chat(personId, before);
  });

  app.post("/community/chat", async (req, reply): Promise<ChatMessageDto[]> => {
    const { personId } = requireAuth(req);
    await requireAgreed(personId);
    const { body } = parse(ChatSchema, req.body);
    await limit(TABLE.chat, personId, 60_000, 5, "You're sending messages quickly. Wait a moment.");
    await ownerDb.insertInto("community_chat").values({ author_id: personId, body }).execute();
    reply.code(201);
    return chat(personId);
  });

  // ---- What's new ----

  app.get("/community/releases", async (req): Promise<ReleaseDto[]> => {
    requireAuth(req);
    const rows = await ownerDb.selectFrom("community_release").selectAll().orderBy("created_at", "desc").limit(30).execute();
    return rows.map(releaseDto);
  });

  // ---- Staff ----

  app.post("/staff/community/releases", async (req, reply): Promise<ReleaseDto> => {
    const auth = await requireStaff(req, "ideas");
    const b = parse(ReleaseSchema, req.body);
    const r = await ownerDb.transaction().execute(async (tx) => {
      const row = await tx
        .insertInto("community_release")
        .values({ title: b.title, new_items: b.newItems, improved_items: b.improvedItems, fixed_items: b.fixedItems, created_by: auth.personId })
        .returningAll()
        .executeTakeFirstOrThrow();
      await audit(tx, { churchId: null, actorId: auth.personId, action: "staff.release_posted", targetType: "community_release", targetId: row.id, data: { title: b.title } });
      return row;
    });
    reply.code(201);
    return releaseDto(r);
  });

  app.delete("/staff/community/releases/:id", async (req): Promise<{ ok: true }> => {
    const auth = await requireStaff(req, "ideas");
    const { id } = parse(IdParam, req.params);
    const r = await ownerDb.deleteFrom("community_release").where("id", "=", id).returning("title").executeTakeFirst();
    if (!r) throw notFound("Release not found");
    await audit(ownerDb, { churchId: null, actorId: auth.personId, action: "staff.release_deleted", targetType: "community_release", targetId: id, data: { title: r.title } });
    return { ok: true };
  });

  app.put("/staff/community/ideas/:id/status", async (req): Promise<IdeaDto> => {
    const auth = await requireStaff(req, "ideas");
    const { id } = parse(IdParam, req.params);
    const { status, note } = parse(IdeaStatusSchema, req.body);
    const idea = await ownerDb.selectFrom("community_idea").select(["title", "status", "author_id"]).where("id", "=", id).where("removed_at", "is", null).executeTakeFirst();
    if (!idea) throw notFound("Idea not found");
    await ownerDb.transaction().execute(async (tx) => {
      await tx.updateTable("community_idea").set({ status, status_note: note || null, status_by: auth.personId, status_at: new Date() }).where("id", "=", id).execute();
      await audit(tx, { churchId: null, actorId: auth.personId, action: "staff.idea_status", targetType: "community_idea", targetId: id, data: { title: idea.title, from: idea.status, to: status } });
      if (status !== idea.status) {
        const voters = await tx.selectFrom("community_idea_vote").select("person_id").where("idea_id", "=", id).execute();
        const data = { title: idea.title, status: IDEA_STATUS_LABEL[status], ideaId: id, note: note || null };
        if (idea.author_id && idea.author_id !== auth.personId) await notify(tx, null, [idea.author_id], "community.idea_status", { ...data, yours: true });
        const others = voters.map((v) => v.person_id).filter((p) => p !== idea.author_id && p !== auth.personId);
        await notify(tx, null, others, "community.idea_status", { ...data, yours: false });
      }
    });
    return (await ideas(auth.personId, { id }))[0]!;
  });

  /** Mark an answer as verified by DaveUp (also the solution, if there is none yet). */
  app.put("/staff/community/answers/:id/verified", async (req): Promise<CommunityQuestionDetailDto> => {
    const auth = await requireStaff(req, "tickets", "mod");
    const { id } = parse(IdParam, req.params);
    const { verified } = parse(z.object({ verified: z.boolean() }), req.body);
    const a = await ownerDb.selectFrom("community_answer").select(["question_id"]).where("id", "=", id).where("removed_at", "is", null).executeTakeFirst();
    if (!a) throw notFound("Answer not found");
    await ownerDb.transaction().execute(async (tx) => {
      await tx.updateTable("community_answer").set({ verified_at: verified ? new Date() : null, verified_by: verified ? auth.personId : null }).where("id", "=", id).execute();
      if (verified) await tx.updateTable("community_question").set({ solved_answer_id: id }).where("id", "=", a.question_id).where("solved_answer_id", "is", null).execute();
      await audit(tx, { churchId: null, actorId: auth.personId, action: verified ? "staff.answer_verified" : "staff.answer_unverified", targetType: "community_answer", targetId: id });
    });
    return questionDetail(auth.personId, a.question_id);
  });

  /** Questions with no answer from DaveUp and no solution yet. */
  app.get("/staff/community/questions", async (req): Promise<CommunityQuestionDto[]> => {
    const auth = await requireStaff(req, "tickets", "mod");
    return questions(auth.personId, { unanswered: true });
  });

  /** Remove (or restore) any Community content. */
  app.put("/staff/community/:kind/:id/removed", async (req): Promise<{ ok: true }> => {
    const auth = await requireStaff(req, "mod");
    const { kind, id } = parse(z.object({ kind: z.enum(["idea", "comment", "question", "answer", "chat"]), id: z.string().uuid() }), req.params);
    const { removed } = parse(z.object({ removed: z.boolean() }), req.body);
    await setRemoved(kind, id, auth.personId, removed);
    await audit(ownerDb, { churchId: null, actorId: auth.personId, action: removed ? "staff.community_removed" : "staff.community_restored", targetType: `community_${kind}`, targetId: id });
    return { ok: true };
  });

  const reportDtos = async (openOnly: boolean): Promise<CommunityReportDto[]> => {
    let q = ownerDb
      .selectFrom("content_report as r")
      .innerJoin("person as p", "p.id", "r.reporter_id")
      .leftJoin("person as a", "a.id", "r.about_id")
      .leftJoin("community_member as m", "m.person_id", "r.about_id")
      .select(["r.id", "r.reason", "r.details", "r.target_type", "r.target_id", "r.created_at", "p.full_name as reporter", "a.full_name as author", "m.warnings"])
      .where("r.target_type", "like", "community\\_%")
      .orderBy("r.created_at", "desc")
      .limit(200);
    if (openOnly) q = q.where("r.handled_at", "is", null);
    const rows = await q.execute();
    return Promise.all(
      rows.map(async (r) => {
        const kind = r.target_type.slice("community_".length) as CommunityKind;
        const c = r.target_id && kind in TABLE ? await contentOf(kind, r.target_id) : null;
        return {
          id: r.id,
          reason: REPORT_REASON_LABEL[r.reason as ReportReason] ?? r.reason,
          details: r.details,
          kind,
          targetId: r.target_id ?? "",
          text: c?.text ?? null,
          authorName: r.author,
          authorWarnings: r.warnings ?? 0,
          removed: !!c?.removed,
          reporterName: r.reporter ?? "Someone",
          createdAt: r.created_at.toISOString(),
          link: c && r.target_id ? linkTo(kind, r.target_id, c.parent) : null,
        };
      }),
    );
  };

  app.get("/staff/community/reports", async (req): Promise<CommunityReportDto[]> => {
    await requireStaff(req, "mod");
    return reportDtos(true);
  });

  /** Remove the content, remove it and warn its author, or dismiss the report. Closes the report. */
  app.post("/staff/community/reports/:id", async (req): Promise<CommunityReportDto[]> => {
    const auth = await requireStaff(req, "mod");
    const { id } = parse(IdParam, req.params);
    const { action } = parse(ModerateSchema, req.body);
    const r = await ownerDb.selectFrom("content_report").select(["target_type", "target_id", "about_id", "handled_at"]).where("id", "=", id).executeTakeFirst();
    if (!r || !r.target_type.startsWith("community_") || !r.target_id) throw notFound("Report not found");
    if (r.handled_at) throw conflict("ALREADY_HANDLED", "Someone has already handled this report");
    const kind = r.target_type.slice("community_".length) as CommunityKind;
    if (!(kind in TABLE)) throw badRequest("BAD_TARGET", "Unknown Community content");
    const c = await contentOf(kind, r.target_id);
    await ownerDb.transaction().execute(async (tx) => {
      if (action !== "dismiss" && c && !c.removed) await sql`update ${sql.table(TABLE[kind])} set removed_at = now(), removed_by = ${auth.personId} where id = ${r.target_id}`.execute(tx);
      if (action === "warn" && c?.author_id) {
        await tx
          .insertInto("community_member")
          .values({ person_id: c.author_id, warnings: 1, last_warned_at: new Date() })
          .onConflict((oc) => oc.column("person_id").doUpdateSet({ warnings: sql`community_member.warnings + 1`, last_warned_at: new Date() }))
          .execute();
        await notify(tx, null, [c.author_id], "community.warned", { what: KIND_WORD[kind] });
      }
      // Every open report about the same thing is settled by one decision.
      await tx.updateTable("content_report").set({ handled_at: new Date(), handled_by: auth.personId }).where("target_type", "=", r.target_type).where("target_id", "=", r.target_id).where("handled_at", "is", null).execute();
      await audit(tx, { churchId: null, actorId: auth.personId, action: `staff.community_${action === "remove" ? "removed" : action === "warn" ? "warned" : "report_dismissed"}`, targetType: r.target_type, targetId: r.target_id, data: { reportId: id } });
    });
    return reportDtos(true);
  });
}
