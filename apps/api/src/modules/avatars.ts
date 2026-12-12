// Profile pictures (Account, "Your profile").
//
// PUT    /me/avatar               the image bytes (WebP, JPEG or PNG, already square and small)
// DELETE /me/avatar
// GET    /people/:personId/avatar the picture, for people who share an organization with them
// GET    /people/avatars          who in your organization has a picture: { personId: version }
//
// The app crops and shrinks the picture before upload, so it is small enough
// to keep in the database. The type is checked from the bytes, not trusted
// from the request, and pictures are served with a locked-down
// Content-Security-Policy so a file can never run as a page.
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import { z } from "zod";
import { AVATAR_MAX_BYTES, type AvatarDirectoryDto } from "@daveup/shared";
import { ownerDb } from "../db/pool";
import { isSuperAdmin, requireAuth, requireMember } from "../lib/context";
import { badRequest, notFound, parse } from "../lib/errors";

const PersonParam = z.object({ personId: z.string().uuid() });
type AvatarMime = "image/webp" | "image/jpeg" | "image/png";

/** The image type from its first bytes; null for anything else. */
export function sniffImage(b: Buffer): AvatarMime | null {
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  return null;
}

const versionOf = (d: Date) => d.getTime().toString(36);

export async function avatarVersionOf(personId: string): Promise<string | null> {
  const r = await ownerDb.selectFrom("person_avatar").select("updated_at").where("person_id", "=", personId).executeTakeFirst();
  return r ? versionOf(r.updated_at) : null;
}

/** People who blocked you or whom you blocked: a block works both ways, pictures included. */
async function blockedWith(viewerId: string): Promise<Set<string>> {
  const rows = await ownerDb
    .selectFrom("person_block")
    .select(["blocker_id", "blocked_id"])
    .where((eb) => eb.or([eb("blocker_id", "=", viewerId), eb("blocked_id", "=", viewerId)]))
    .execute();
  return new Set(rows.map((r) => (r.blocker_id === viewerId ? r.blocked_id : r.blocker_id)));
}

/** You, DaveUp staff, or someone in an organization with them (approved, or asking to join), unless either blocked the other. */
async function maySee(viewerId: string, personId: string): Promise<boolean> {
  if (viewerId === personId) return true;
  if ((await blockedWith(viewerId)).has(personId)) return false;
  const shared = await ownerDb
    .selectFrom("membership as a")
    .innerJoin("membership as b", "b.church_id", "a.church_id")
    .select("a.id")
    .where("a.person_id", "=", viewerId)
    .where("a.status", "=", "approved")
    .where("b.person_id", "=", personId)
    .where("b.status", "in", ["approved", "pending"])
    .limit(1)
    .executeTakeFirst();
  return !!shared || (await isSuperAdmin(viewerId));
}

export async function avatarRoutes(app: FastifyInstance) {
  // The upload arrives as raw bytes, in its own scope so no JSON parsing applies.
  await app.register(async (raw) => {
    raw.removeAllContentTypeParsers();
    raw.addContentTypeParser("*", { parseAs: "buffer", bodyLimit: AVATAR_MAX_BYTES }, (_req, body, done) => done(null, body));
    raw.put("/me/avatar", { bodyLimit: AVATAR_MAX_BYTES }, async (req): Promise<{ avatarVersion: string }> => {
      const { personId } = requireAuth(req);
      const bytes = Buffer.isBuffer(req.body) ? req.body : null;
      if (!bytes || bytes.length === 0) throw badRequest("NO_IMAGE", "Choose a picture to upload");
      const mime = sniffImage(bytes);
      if (!mime) throw badRequest("NOT_AN_IMAGE", "Use a JPEG, PNG or WebP picture");
      const row = await ownerDb
        .insertInto("person_avatar")
        .values({ person_id: personId, mime, bytes })
        .onConflict((oc) => oc.column("person_id").doUpdateSet({ mime, bytes, updated_at: sql`now()` }))
        .returning("updated_at")
        .executeTakeFirstOrThrow();
      return { avatarVersion: versionOf(row.updated_at) };
    });
  });

  app.delete("/me/avatar", async (req): Promise<{ avatarVersion: null }> => {
    const { personId } = requireAuth(req);
    await ownerDb.deleteFrom("person_avatar").where("person_id", "=", personId).execute();
    return { avatarVersion: null };
  });

  app.get("/people/avatars", async (req): Promise<AvatarDirectoryDto> => {
    const ctx = await requireMember(req);
    const rows = await ownerDb
      .selectFrom("person_avatar as v")
      .innerJoin("membership as m", "m.person_id", "v.person_id")
      .select(["v.person_id", "v.updated_at"])
      .where("m.church_id", "=", ctx.membership.churchId)
      .where("m.status", "in", ["approved", "pending"])
      .execute();
    const blocked = await blockedWith(ctx.personId);
    return Object.fromEntries(rows.filter((r) => !blocked.has(r.person_id)).map((r) => [r.person_id, versionOf(r.updated_at)]));
  });

  app.get("/people/:personId/avatar", async (req, reply) => {
    const { personId: viewer } = requireAuth(req);
    const { personId } = parse(PersonParam, req.params);
    // No picture and not allowed look the same.
    if (!(await maySee(viewer, personId))) throw notFound();
    const a = await ownerDb.selectFrom("person_avatar").select(["mime", "bytes", "updated_at"]).where("person_id", "=", personId).executeTakeFirst();
    if (!a) throw notFound();
    const etag = `"${versionOf(a.updated_at)}"`;
    reply.header("etag", etag);
    // The app asks for ?v=<version>, so a new picture is a new address.
    reply.header("cache-control", "private, max-age=604800");
    reply.header("x-content-type-options", "nosniff");
    reply.header("content-security-policy", "default-src 'none'; sandbox");
    if (req.headers["if-none-match"] === etag) return reply.code(304).send();
    reply.header("content-type", a.mime);
    return reply.send(a.bytes);
  });
}
