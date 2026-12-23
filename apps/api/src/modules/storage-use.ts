// Where an organization's storage goes, for its administrators (Plan and
// billing, "Manage files"). Totals for every space; names of files only from
// spaces the administrator is in, and nothing but one total for private chats.
import type { FastifyInstance } from "fastify";
import { sql } from "kysely";
import type { StorageDto, StorageFileDto } from "@daveup/shared";
import { ownerDb, withTenant } from "../db/pool";
import { fileUrl, requireConversationMember } from "../lib/chat";
import { requireAdmin } from "../lib/context";
import { libraryFileInUse, storageUse } from "../lib/limits";

const LARGEST = 25;

export async function storageUseRoutes(app: FastifyInstance) {
  app.get("/admin/storage", async (req): Promise<StorageDto> => {
    const ctx = await requireAdmin(req);
    const churchId = ctx.membership.churchId;
    const [use, church, library] = await Promise.all([
      storageUse(ownerDb, churchId),
      ownerDb.selectFrom("church").select("storage_packs").where("id", "=", churchId).executeTakeFirstOrThrow(),
      sql<{ bytes: string; files: string }>`select coalesce(sum(f.size_bytes), 0) as bytes, count(*) as files from library_file f where f.church_id = ${churchId} and f.status = 'ready' and ${libraryFileInUse}`.execute(ownerDb),
    ]);
    const inside = await withTenant(churchId, async (tx) => {
      const { rows } = await sql<{ id: string | null; name: string | null; bytes: string; files: string }>`
        with recursive tree as (
          select id, id as root, name, kind from conversation where parent_id is null
          union all
          select c.id, t.root, t.name, t.kind from conversation c join tree t on c.parent_id = t.id
        )
        select case when t.kind in ('direct', 'group') then null else t.root end as id,
          case when t.kind in ('direct', 'group') then null when t.kind = 'general' then coalesce(t.name, 'General') else t.name end as name,
          sum(f.size_bytes) as bytes, count(*) as files
        from shared_file f join tree t on t.id = f.conversation_id
        where f.status = 'ready' group by 1, 2 order by 3 desc`.execute(tx);

      const big = await tx
        .selectFrom("shared_file as f")
        .innerJoin("conversation as c", "c.id", "f.conversation_id")
        .leftJoin("person as p", "p.id", "f.uploader_id")
        .select(["f.id", "f.name", "f.mime", "f.size_bytes", "f.created_at", "f.conversation_id", "p.full_name"])
        .where("f.status", "=", "ready")
        .where("c.kind", "not in", ["direct", "group"])
        // Only places they are in; the full check follows for each.
        .where((e) => e.exists(e.selectFrom("conversation_member as m").select("m.person_id").whereRef("m.conversation_id", "=", "c.id").where("m.person_id", "=", ctx.personId)))
        .orderBy("f.size_bytes", "desc")
        .limit(LARGEST)
        .execute();
      const places = new Map<string, string | null>();
      for (const id of new Set(big.map((f) => f.conversation_id))) {
        const p = await requireConversationMember(tx, id, ctx.personId, true).catch(() => null);
        const root = p && (p.root.name ?? "General");
        places.set(id, p && (p.root.id === p.conv.id ? root : `${root} · ${p.conv.name}`));
      }
      const mine = big.filter((f) => places.get(f.conversation_id));
      const shown = mine.length ? await tx.selectFrom("message").select(["id", "file_id"]).where("file_id", "in", mine.map((f) => f.id)).where("deleted_at", "is", null).execute() : [];
      return {
        rows,
        largest: mine.map((f): StorageFileDto => {
          const at = shown.filter((m) => m.file_id === f.id);
          return { id: f.id, name: f.name, mime: f.mime, size: Number(f.size_bytes), uploaderName: f.full_name ?? "Member", createdAt: f.created_at.toISOString(), conversationId: f.conversation_id, place: places.get(f.conversation_id)!, url: fileUrl(f.id), messageId: at.length === 1 ? at[0]!.id : null };
        }),
      };
    });
    const chats = inside.rows.find((r) => r.id === null);
    return {
      ...use,
      packs: church.storage_packs,
      spaces: inside.rows.filter((r) => r.id !== null).map((r) => ({ id: r.id!, name: r.name ?? "Space", bytes: Number(r.bytes), files: Number(r.files) })),
      chats: { bytes: Number(chats?.bytes ?? 0), files: Number(chats?.files ?? 0) },
      library: { bytes: Number(library.rows[0]!.bytes), files: Number(library.rows[0]!.files) },
      largest: inside.largest,
    };
  });
}
