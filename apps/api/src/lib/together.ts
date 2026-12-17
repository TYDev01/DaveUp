// Who can open a journal entry, project, vision board or team note.
//
// The owner can do everything. Anyone else needs a row in collab_access, for
// themselves or for a Space they are in, and it counts only while they are an
// approved member of the organization it was shared in. Reading an entry can
// also come from a project it was added to. Anything a person cannot open is
// "not found", so nobody can probe what exists.
import { sql, type Kysely } from "kysely";
import type { Access, AccessLevel, ItemType, MemberDto, ShareTarget } from "@daveup/shared";
import { ownerDb } from "../db/pool";
import type { DB } from "../db/types";
import { badRequest, forbidden, notFound } from "./errors";

const RANK: Record<Access, number> = { view: 1, comment: 2, edit: 3, owner: 4 };
export const atLeast = (have: Access, need: Access) => RANK[have] >= RANK[need];
const best = (levels: Access[]): Access | null => levels.sort((a, b) => RANK[b] - RANK[a])[0] ?? null;

/** Access rows that reach this person now. */
export async function accessRows(personId: string, where: { itemId?: string; entryId?: string } = {}, db: Kysely<DB> = ownerDb) {
  let q = db
    .selectFrom("collab_access as a")
    .innerJoin("membership as m", (j) => j.onRef("m.church_id", "=", "a.church_id").on("m.person_id", "=", personId).on("m.status", "=", "approved"))
    .innerJoin("church as c", (j) => j.onRef("c.id", "=", "a.church_id").on("c.status", "!=", "suspended"))
    .select(["a.id", "a.item_id", "a.entry_id", "a.person_id", "a.conversation_id", "a.level"])
    .where((e) => e.or([e("a.person_id", "=", personId), e.exists(e.selectFrom("conversation_member as cm").select("cm.person_id").whereRef("cm.conversation_id", "=", "a.conversation_id").where("cm.person_id", "=", personId))]))
    .where((e) => e.not(e.exists(e.selectFrom("collab_left as l").select("l.access_id").whereRef("l.access_id", "=", "a.id").where("l.person_id", "=", personId))));
  if (where.itemId) q = q.where("a.item_id", "=", where.itemId);
  if (where.entryId) q = q.where("a.entry_id", "=", where.entryId);
  return q.execute();
}

export type ItemRow = { id: string; type: ItemType; owner_id: string; church_id: string | null; title: string; config: Record<string, any>; project_id: string | null; archived_at: Date | null; created_at: Date; updated_at: Date };

/** An item this person can open, with at least the access asked for. */
export async function itemFor(personId: string, id: string, need: Access = "view", type?: ItemType): Promise<{ item: ItemRow; access: Access }> {
  const item = (await ownerDb.selectFrom("collab_item").selectAll().where("id", "=", id).executeTakeFirst()) as ItemRow | undefined;
  if (!item || (type && item.type !== type)) throw notFound();
  const access: Access | null = item.owner_id === personId ? "owner" : best((await accessRows(personId, { itemId: id })).map((r) => r.level));
  if (!access) throw notFound();
  if (!atLeast(access, need)) throw forbidden(need === "owner" ? "Only the owner can do this" : "You have view access. Ask the owner if you need to change this.");
  return { item, access };
}

/** A live journal entry this person can open. Sharing it never includes its folder or other entries. */
export async function entryFor(personId: string, id: string, need: Access = "view") {
  const entry = await ownerDb
    .selectFrom("journal_entry as j")
    .innerJoin("person as p", "p.id", "j.person_id")
    .select(["j.id", "j.person_id", "j.kind", "j.title", "j.body", "j.details", "j.created_at", "j.updated_at", "p.full_name as owner_name"])
    .where("j.id", "=", id)
    .where("j.deleted_at", "is", null)
    .executeTakeFirst();
  if (!entry) throw notFound("Entry not found");
  let access: Access | null = entry.person_id === personId ? "owner" : best((await accessRows(personId, { entryId: id })).map((r) => r.level));
  if (!access) {
    const projects = await ownerDb.selectFrom("project_entry").select("project_id").where("entry_id", "=", id).execute();
    for (const p of projects) if (await itemFor(personId, p.project_id).catch(() => null)) access = "view";
  }
  if (!access) throw notFound("Entry not found");
  if (!atLeast(access, need)) throw forbidden(need === "owner" ? "Only the owner can do this" : "You have view access. Ask the owner if you need to change this.");
  return { entry, access };
}

/** Either kind of target, for sharing and comments. */
export async function targetFor(personId: string, target: ShareTarget, id: string, need: Access = "view") {
  if (target === "entries") {
    const { entry, access } = await entryFor(personId, id, need);
    return { access, ownerId: entry.person_id, title: entry.title || "A journal entry", type: "entry" as const, churchId: null, path: `/journal/shared/${id}`, ref: { item_id: null, entry_id: id } };
  }
  const { item, access } = await itemFor(personId, id, need);
  return { access, ownerId: item.owner_id, title: item.title, type: item.type, churchId: item.church_id, path: itemPath(item.type, id), ref: { item_id: id, entry_id: null } };
}
export const itemPath = (type: ItemType, id: string) => `/journal/${type === "project" ? "projects" : type === "board" ? "boards" : "notes"}/${id}`;

/** Everyone who can open a target, the owner first. */
export async function membersOf(ref: { item_id: string | null; entry_id: string | null }, ownerId: string): Promise<MemberDto[]> {
  const rows = await sql<{ id: string; name: string | null; level: AccessLevel }>`
    select p.id, p.full_name as name, a.level
    from collab_access a
    join church c on c.id = a.church_id and c.status <> 'suspended'
    left join conversation_member cm on cm.conversation_id = a.conversation_id
    join person p on p.id = coalesce(a.person_id, cm.person_id)
    join membership m on m.church_id = a.church_id and m.person_id = p.id and m.status = 'approved'
    where ${ref.item_id ? sql`a.item_id = ${ref.item_id}` : sql`a.entry_id = ${ref.entry_id}`}
      and not exists (select 1 from collab_left l where l.access_id = a.id and l.person_id = p.id)
    order by p.full_name`.execute(ownerDb);
  const owner = await ownerDb.selectFrom("person").select("full_name").where("id", "=", ownerId).executeTakeFirstOrThrow();
  const out = new Map<string, MemberDto>([[ownerId, { personId: ownerId, name: owner.full_name ?? "Member", level: "owner" }]]);
  for (const r of rows.rows) {
    const had = out.get(r.id);
    if (!had || RANK[r.level] > RANK[had.level]) out.set(r.id, { personId: r.id, name: r.name ?? "Member", level: r.level });
  }
  return [...out.values()];
}

export async function requireMemberOf(item: ItemRow, personId: string): Promise<MemberDto> {
  const m = (await membersOf({ item_id: item.id, entry_id: null }, item.owner_id)).find((x) => x.personId === personId);
  if (!m) throw badRequest("NOT_A_MEMBER", "Choose someone who is a member here");
  return m;
}

export const touch = (db: Kysely<DB>, itemId: string) => db.updateTable("collab_item").set({ updated_at: new Date() }).where("id", "=", itemId).execute();

export async function nameOf(personId: string): Promise<string> {
  return (await ownerDb.selectFrom("person").select("full_name").where("id", "=", personId).executeTakeFirst())?.full_name ?? "Member";
}

/** My own uploaded file, ready to attach. */
export async function ownFile(personId: string, fileId: string | null | undefined, images = false): Promise<string | null> {
  if (!fileId) return null;
  const f = await ownerDb.selectFrom("journal_file").select(["id", "mime"]).where("id", "=", fileId).where("person_id", "=", personId).where("status", "=", "ready").executeTakeFirst();
  if (!f) throw badRequest("NO_FILE", "Upload the file first");
  if (images && !/^image\/(png|jpe?g|webp|gif)$/.test(f.mime)) throw badRequest("NOT_A_PHOTO", "Choose a photo (PNG, JPEG, WebP or GIF)");
  return f.id;
}
export const fileHref = (id: string) => `/api/journal-files/${id}/download?inline=1`;
