// Check-ins: a leader asks everyone in a space one question. The question is a
// card in the chat; each answer is private, seen by the space's leaders only.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { isSpaceKind, mergeFor, mergeForAll, QuestionSchema, SpaceAnswerSchema, type QuestionDto, type QuestionResultsDto } from "@daveup/shared";
import { withTenant, type Tx } from "../db/pool";
import { loadConversation, personName, postMessage, requirePostable } from "../lib/chat";
import { requireMember } from "../lib/context";
import { badRequest, conflict, forbidden, notFound, parse } from "../lib/errors";
import { notify } from "../lib/notify";
import { calledOf } from "../lib/send";

const IdParam = z.object({ id: z.string().uuid() });
const NUDGE_HOURS = 6;
type Ctx = { tx: Tx; me: string; admin: boolean; churchId: string };

async function run<T>(req: FastifyRequest, fn: (c: Ctx) => Promise<T>): Promise<T> {
  const ctx = await requireMember(req);
  const churchId = ctx.membership.churchId;
  return withTenant(churchId, (tx) => fn({ tx, me: ctx.personId, admin: ctx.membership.isAdmin, churchId }));
}

async function questionFor({ tx, me, admin }: Ctx, id: string, lead = false) {
  const q = await tx.selectFrom("space_question").selectAll().where("id", "=", id).executeTakeFirst();
  if (!q) throw notFound("Check-in not found");
  const place = await loadConversation(tx, q.conversation_id, me, { adminMayManage: true, isAdmin: admin });
  if (lead && !place.manages) throw forbidden("Only leaders of this space can see the answers");
  return { q, place };
}

async function dto(c: Ctx, id: string): Promise<QuestionDto> {
  const { q, place } = await questionFor(c, id);
  const [answers, members, mine] = await Promise.all([
    c.tx.selectFrom("space_answer").select(["person_id", "choice", "note"]).where("question_id", "=", id).execute(),
    c.tx.selectFrom("conversation_member").select("person_id").where("conversation_id", "=", q.conversation_id).where("person_id", "!=", q.asked_by).execute(),
    calledOf(c.tx, [c.me]),
  ]);
  const my = answers.find((a) => a.person_id === c.me);
  const lead = place.manages;
  return {
    id: q.id,
    conversationId: q.conversation_id,
    spaceName: place.root.name ?? "Space",
    // Each person reads it with their own name; leaders see it as everyone does.
    question: q.asked_by !== c.me && mine[0] ? mergeFor(q.question, mine[0]) : mergeForAll(q.question),
    options: q.options,
    closed: !!q.closed_at,
    canManage: lead,
    mine: my ? { choice: my.choice, note: my.note } : null,
    asked: members.length,
    answered: lead ? answers.length : null,
    flagged: lead ? answers.filter((a) => q.options[a.choice]?.flag).length : null,
    createdAt: q.created_at.toISOString(),
  };
}

export async function spaceQuestionRoutes(app: FastifyInstance) {
  /** Every check-in of the spaces you are in, newest first. */
  app.get("/questions", async (req): Promise<QuestionDto[]> =>
    run(req, async (c) => {
      const rows = await c.tx
        .selectFrom("space_question as q")
        .innerJoin("conversation_member as cm", (j) => j.onRef("cm.conversation_id", "=", "q.conversation_id").on("cm.person_id", "=", c.me))
        .select("q.id")
        .orderBy("q.created_at", "desc")
        .limit(50)
        .execute();
      const out: QuestionDto[] = [];
      for (const r of rows) out.push(await dto(c, r.id));
      return out;
    }),
  );

  app.post("/conversations/:id/questions", async (req, reply): Promise<QuestionDto> => {
    const b = parse(QuestionSchema, req.body);
    const out = await run(req, async (c) => {
      const { id } = parse(IdParam, req.params);
      const place = await loadConversation(c.tx, id, c.me, { isAdmin: c.admin });
      if (!isSpaceKind(place.conv.kind)) throw badRequest("NOT_A_SPACE", "Check-ins are for Cells, departments and General");
      if (!place.manages) throw forbidden("Only leaders can send a check-in");
      requirePostable(place);
      const q = await c.tx.insertInto("space_question").values({ church_id: c.churchId, conversation_id: id, asked_by: c.me, question: b.question, options: JSON.stringify(b.options) }).returning("id").executeTakeFirstOrThrow();
      await postMessage(c.tx, { churchId: c.churchId, conversationId: id, senderId: c.me, kind: "text", body: mergeForAll(b.question), data: { card: { type: "question", id: q.id } } });
      const others = await c.tx.selectFrom("conversation_member").select("person_id").where("conversation_id", "=", id).where("person_id", "!=", c.me).execute();
      await notify(c.tx, c.churchId, others.map((o) => o.person_id), "space.question", { byName: await personName(c.tx, c.me), spaceName: place.conv.name!, conversationId: id });
      return dto(c, q.id);
    });
    reply.code(201);
    return out;
  });

  app.get("/questions/:id", async (req): Promise<QuestionDto> => run(req, (c) => dto(c, parse(IdParam, req.params).id)));

  /** Answer, or change your answer while it is open. */
  app.put("/questions/:id/answer", async (req): Promise<QuestionDto> => {
    const b = parse(SpaceAnswerSchema, req.body);
    return run(req, async (c) => {
      const { q, place } = await questionFor(c, parse(IdParam, req.params).id);
      if (!place.member) throw forbidden("Join this space to answer");
      if (q.asked_by === c.me) throw forbidden("You asked this one. The others answer it.");
      if (q.closed_at) throw conflict("CLOSED", "This check-in is closed");
      if (!q.options[b.choice]) throw badRequest("NO_SUCH_ANSWER", "Choose one of the answers");
      const set = { choice: b.choice, note: b.note, answered_at: new Date() };
      await c.tx.insertInto("space_answer").values({ question_id: q.id, church_id: c.churchId, person_id: c.me, ...set }).onConflict((oc) => oc.columns(["question_id", "person_id"]).doUpdateSet(set)).execute();
      return dto(c, q.id);
    });
  });

  app.get("/questions/:id/results", async (req): Promise<QuestionResultsDto> =>
    run(req, async (c) => {
      const { q } = await questionFor(c, parse(IdParam, req.params).id, true);
      const answers = await c.tx
        .selectFrom("space_answer as a")
        .innerJoin("person as p", "p.id", "a.person_id")
        .select(["p.id", "p.full_name", "a.choice", "a.note", "a.answered_at"])
        .where("a.question_id", "=", q.id)
        .orderBy("a.answered_at", "desc")
        .execute();
      const people = await c.tx.selectFrom("conversation_member as cm").innerJoin("person as p", "p.id", "cm.person_id").select(["p.id", "p.full_name"]).where("cm.conversation_id", "=", q.conversation_id).where("p.id", "!=", q.asked_by).orderBy("p.full_name").execute();
      return {
        ...(await dto(c, q.id)),
        answers: answers.map((a) => ({ personId: a.id, fullName: a.full_name ?? "Former member", choice: a.choice, note: a.note, at: a.answered_at.toISOString() })),
        waiting: people.filter((p) => !answers.some((a) => a.id === p.id)).map((p) => ({ personId: p.id, fullName: p.full_name ?? "Member" })),
        nudgedAt: q.nudged_at?.toISOString() ?? null,
      };
    }),
  );

  app.post("/questions/:id/nudge", async (req): Promise<{ told: number }> =>
    run(req, async (c) => {
      const { q, place } = await questionFor(c, parse(IdParam, req.params).id, true);
      if (q.closed_at) throw conflict("CLOSED", "This check-in is closed");
      if (q.nudged_at && Date.now() - q.nudged_at.getTime() < NUDGE_HOURS * 3_600_000) throw conflict("JUST_SENT", "A reminder was sent a short while ago. Give people time to answer.");
      const rows = await c.tx
        .selectFrom("conversation_member as cm")
        .select("cm.person_id")
        .where("cm.conversation_id", "=", q.conversation_id)
        .where("cm.person_id", "!=", q.asked_by)
        .where((e) => e.not(e.exists(e.selectFrom("space_answer as a").select("a.person_id").where("a.question_id", "=", q.id).whereRef("a.person_id", "=", "cm.person_id"))))
        .execute();
      await notify(c.tx, c.churchId, rows.map((r) => r.person_id), "space.question", { byName: await personName(c.tx, c.me), spaceName: place.root.name!, conversationId: q.conversation_id });
      await c.tx.updateTable("space_question").set({ nudged_at: new Date() }).where("id", "=", q.id).execute();
      return { told: rows.length };
    }),
  );

  app.post("/questions/:id/close", async (req): Promise<QuestionDto> =>
    run(req, async (c) => {
      const { q } = await questionFor(c, parse(IdParam, req.params).id, true);
      await c.tx.updateTable("space_question").set({ closed_at: new Date() }).where("id", "=", q.id).where("closed_at", "is", null).execute();
      return dto(c, q.id);
    }),
  );
}
