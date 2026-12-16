// The daily verse (what each person chose) and message guides: a message in
// short, with questions and a practice, checked by an administrator before
// members see it.
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { GuideReviewSchema, MessageGuideSchema, VERSE_TOPICS, VersePrefsSchema, type MessageGuideDto, type VersePrefsDto, type VerseTopic } from "@daveup/shared";
import { ownerDb } from "../db/pool";
import { currentMembership, requireAuth } from "../lib/context";
import { conflict, forbidden, notFound, parse } from "../lib/errors";
import { IdParam, viewer, type Viewer } from "./learning";
import type { FastifyRequest } from "fastify";

async function prefs(req: FastifyRequest): Promise<VersePrefsDto> {
  const { personId, activeChurchId, personal } = requireAuth(req);
  const [p, m] = await Promise.all([
    ownerDb.selectFrom("person").select(["full_name", "preferred_name", "verse_named", "verse_name", "verse_topics"]).where("id", "=", personId).executeTakeFirstOrThrow(),
    currentMembership(personId, activeChurchId, personal),
  ]);
  const org = m?.status === "approved" ? await ownerDb.selectFrom("church").select("personal_verse").where("id", "=", m.churchId).executeTakeFirst() : null;
  return {
    named: p.verse_named,
    name: p.verse_name ?? (p.preferred_name?.trim() || (p.full_name ?? "").trim().split(/\s+/)[0] || ""),
    topics: p.verse_topics.filter((t): t is VerseTopic => (VERSE_TOPICS as readonly string[]).includes(t)),
    originalOnly: org?.personal_verse === false,
  };
}

const canReview = (v: Viewer) => v.isAdmin && !!v.churchId;
const canWrite = (v: Viewer) => canReview(v) || v.instructor;

export async function wordRoutes(app: FastifyInstance) {
  app.get("/verse", prefs);

  app.put("/verse", async (req) => {
    const { personId } = requireAuth(req);
    const b = parse(VersePrefsSchema, req.body);
    await ownerDb.updateTable("person").set({ verse_named: b.named, verse_name: b.name || null, verse_topics: b.topics }).where("id", "=", personId).execute();
    return prefs(req);
  });

  /** Administrators: show members their name in the verse, or the original wording only. */
  app.put("/verse/organization", async (req): Promise<{ personal: boolean }> => {
    const v = await viewer(req);
    if (!v.isAdmin || !v.churchId) throw forbidden("Only administrators can change this");
    const { personal } = parse(z.object({ personal: z.boolean() }), req.body);
    await ownerDb.updateTable("church").set({ personal_verse: personal }).where("id", "=", v.churchId).execute();
    return { personal };
  });

  // ---- Message guides ----

  const guides = async (v: Viewer, onlyId?: string): Promise<MessageGuideDto[]> => {
    if (!v.churchId) return [];
    let q = ownerDb.selectFrom("message_guide as g").innerJoin("person as p", "p.id", "g.created_by").selectAll("g").select("p.full_name").where("g.church_id", "=", v.churchId).orderBy("g.preached_on", "desc");
    if (!canReview(v)) q = q.where((e) => e.or([e("g.status", "=", "published"), e("g.created_by", "=", v.personId)]));
    if (onlyId) q = q.where("g.id", "=", onlyId);
    return (await q.execute()).map((g) => ({
      id: g.id, title: g.title, scripture: g.scripture, preachedOn: g.preached_on, summary: g.summary, reflect: g.reflect, practice: g.practice, status: g.status,
      note: g.created_by === v.personId || canReview(v) ? g.note : null, author: g.full_name ?? "", mine: g.created_by === v.personId,
    }));
  };
  const one = async (v: Viewer, id: string) => {
    const [g] = await guides(v, id);
    if (!g) throw notFound("Guide not found");
    return g;
  };

  app.get("/guides", async (req) => guides(await viewer(req)));
  app.get("/guides/:id", async (req) => one(await viewer(req), parse(IdParam, req.params).id));

  const values = (b: z.output<typeof MessageGuideSchema>) => ({ title: b.title, scripture: b.scripture, preached_on: b.preachedOn, summary: b.summary, reflect: b.reflect, practice: b.practice });

  app.post("/guides", async (req, reply): Promise<MessageGuideDto> => {
    const v = await viewer(req);
    if (!canWrite(v)) throw forbidden("Only instructors and administrators write guides");
    const b = parse(MessageGuideSchema, req.body);
    const { id } = await ownerDb.insertInto("message_guide").values({ church_id: v.churchId!, ...values(b), created_by: v.personId }).returning("id").executeTakeFirstOrThrow();
    reply.code(201);
    return one(v, id);
  });

  /** Any change goes back for review. */
  app.put("/guides/:id", async (req): Promise<MessageGuideDto> => {
    const v = await viewer(req);
    const g = await one(v, parse(IdParam, req.params).id);
    if (!g.mine && !canReview(v)) throw forbidden("You cannot change this guide");
    const b = parse(MessageGuideSchema, req.body);
    await ownerDb.updateTable("message_guide").set({ ...values(b), status: "pending", note: null, updated_at: new Date() }).where("id", "=", g.id).execute();
    return one(v, g.id);
  });

  app.post("/guides/:id/review", async (req): Promise<MessageGuideDto> => {
    const v = await viewer(req);
    const g = await one(v, parse(IdParam, req.params).id);
    if (!canReview(v)) throw forbidden("Only administrators review guides");
    const b = parse(GuideReviewSchema, req.body);
    if (b.approve && g.status === "published") throw conflict("PUBLISHED", "This guide is already published");
    await ownerDb.updateTable("message_guide").set({ status: b.approve ? "published" : "returned", note: b.note || null, updated_at: new Date() }).where("id", "=", g.id).execute();
    return one(v, g.id);
  });

  app.delete("/guides/:id", async (req): Promise<{ ok: true }> => {
    const v = await viewer(req);
    const g = await one(v, parse(IdParam, req.params).id);
    if (!g.mine && !canReview(v)) throw forbidden("You cannot remove this guide");
    await ownerDb.deleteFrom("message_guide").where("id", "=", g.id).execute();
    return { ok: true };
  });
}
