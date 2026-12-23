"use client";
// The Library: videos, audio, documents, images, links and message guides.
import { useState } from "react";
import { type LibraryItemType, type MessageGuideDto, type ResourceDto, type ResourceListDto } from "@daveup/shared";
import { VideoEmbed, sizeLabel } from "@/components/library/kit";
import { useApi } from "@/lib/api";
import { Buy, SaleLines, saleTag } from "./Buy";
import { Box, Go, Pending, Root, Row, Select, Sub, dayOf, journalHref, type IconName } from "./kit";

type Kind = LibraryItemType | "Message guide";
export const TYPE_ICON: Record<Kind, IconName> = { Video: "video", Audio: "audio", Document: "reading", Image: "image", Link: "link", "Message guide": "book" };
const TYPES: [string, string][] = [["All", "All types"], ["Video", "Videos"], ["Audio", "Audio"], ["Document", "Documents"], ["Image", "Images"], ["Link", "Links"], ["Message guide", "Message guides"]];
export const sourceOf = (r: ResourceDto, org: string | null) => (r.scope === "daveup" ? "DaveUp" : (org ?? "Your organization"));

export function Library() {
  const list = useApi<ResourceListDto>("/resources");
  const guides = useApi<MessageGuideDto[]>("/guides");
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("All");
  const [type, setType] = useState("All");
  const d = list.data;
  if (!d) return <Root tab="library"><Pending error={list.error} retry={list.reload} /></Root>;
  const items = [
    ...d.resources.map((r) => {
      const t: Kind = r.type;
      return { sale: saleTag(r.sale, r.canEdit), key: r.id, type: t, title: r.title, cat: r.category, at: r.createdAt, sub: [t, r.file && t !== "Video" ? sizeLabel(r.file.size) : null, sourceOf(r, d.rights.orgName)].filter(Boolean).join(" · "), href: `/resources/library/${r.id}`, find: `${r.title} ${r.description ?? ""} ${r.category}` };
    }),
    ...(guides.data ?? []).filter((g) => g.status === "published").map((g) => ({ key: g.id, type: "Message guide" as Kind, sale: null, title: g.title, cat: "Message guides", at: `${g.preachedOn}T12:00:00Z`, sub: `Message guide · ${dayOf(g.preachedOn)}`, href: `/resources/library/guide/${g.id}`, find: `${g.title} ${g.scripture} ${g.summary}` })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const cats = ["All", ...new Set(items.map((i) => i.cat))];
  const shown = items.filter((i) => (cat === "All" || i.cat === cat) && (type === "All" || i.type === type) && i.find.toLowerCase().includes(q.trim().toLowerCase()));
  const fresh = Date.now() - 7 * 86_400_000;
  return (
    <Root tab="library">
      <input type="search" aria-label="Search the library" placeholder="Search the library" value={q} onChange={(e) => setQ(e.target.value)} />
      {cats.length > 2 && (
        <div className="rs-chips">
          {cats.map((c) => <button key={c} type="button" aria-pressed={c === cat} onClick={() => setCat(c)}>{c}</button>)}
        </div>
      )}
      <Select label="Type" options={TYPES} value={type} onChange={(e) => setType(e.target.value)} />
      {shown.map((i) => <Row key={i.key} icon={TYPE_ICON[i.type]} title={i.title} sub={i.sub} tag={i.sale ?? (new Date(i.at).getTime() > fresh ? "New" : null)} href={i.href} />)}
      {shown.length === 0 && (
        <Box>
          <div className="rs-lead">{items.length ? "Nothing matches" : "Nothing here yet"}</div>
          <div className="rs-mut">{items.length ? "Try another word or type." : d.rights.orgName ? "Teachings, guides and files from your organization and DaveUp appear here." : "Teachings, guides and files from DaveUp appear here."}</div>
        </Box>
      )}
      {(d.rights.org || d.rights.daveup) && <Go href="/resources/teach/library" kind="line">Library publishing</Go>}
    </Root>
  );
}

export function LibraryItem({ id }: { id: string }) {
  const list = useApi<ResourceListDto>("/resources");
  const d = list.data;
  const r = d?.resources.find((x) => x.id === id);
  const back = "/resources/library";
  if (!d || !r) return <Sub back={back} title="Library">{d ? <Box>This item is no longer in the Library.</Box> : <Pending error={list.error} retry={list.reload} />}</Sub>;
  const type = r.type;
  const eyebrow = `Library · ${type} · ${sourceOf(r, d.rights.orgName)}`;
  if (r.locked && r.sale)
    return (
      <Sub back={back} eyebrow={eyebrow} title={r.title}>
        <Box>
          <div className="rs-lead">{r.sale.access === "ended" ? "Your access has ended" : "Locked until payment is confirmed"}</div>
          {r.sale.access === "ended" && <div className="rs-mut">Your access period ended, or the payment was refunded. Your own notes are kept.</div>}
          {r.description && <div className="rs-text">{r.description}</div>}
        </Box>
        <SaleLines sale={r.sale} org={d.rights.orgName ?? "your organization"} />
        <Buy kind="resource" id={r.id} sale={r.sale} label="Buy access" onPaid={() => void list.reload()} />
      </Sub>
    );
  const src = r.file ? `${r.file.url}?inline=1` : null;
  return (
    <Sub back={back} eyebrow={eyebrow} title={r.title}>
      {r.sale?.access === "active" && <div className="rs-sm">Bought{r.sale.until ? ` · Access until ${dayOf(r.sale.until)}` : ""}</div>}
      {type === "Video" && (src ? <div className="rs-video"><video src={src} controls playsInline preload="metadata" aria-label={r.title} /></div> : <VideoEmbed url={r.url!} title={r.title} />)}
      {type === "Audio" && src && <Box><audio src={src} controls preload="metadata" style={{ width: "100%" }} aria-label={r.title} /></Box>}
      {type === "Image" && src && <img src={src} alt={r.title} style={{ borderRadius: 16, width: "100%" }} />}
      {r.description && <Box><div className="rs-text">{r.description}</div></Box>}
      {r.kind === "link" && <div className="rs-sm" style={{ overflowWrap: "anywhere" }}>{r.url}</div>}
      {r.kind === "link" && <Go href={r.url!}>Open the website</Go>}
      {type === "Document" && src && <Go href={src}>Open {r.file!.name.split(".").pop()?.toUpperCase()}</Go>}
      <Go href={journalHref("note", r.title)} kind="line">Take notes in Journal</Go>
      {r.file && <a className="rs-link" href={r.file.url} download>Download · {sizeLabel(r.file.size)}</a>}
    </Sub>
  );
}

export function GuideBody({ g }: { g: MessageGuideDto }) {
  return (
    <>
      <Box>
        <div className="rs-eye">In short</div>
        <div className="rs-text">{g.summary}</div>
      </Box>
      <Box>
        <div className="rs-eye">Reflect</div>
        {g.reflect.map((q) => <div key={q} className="rs-text">{q}</div>)}
      </Box>
      <Box>
        <div className="rs-eye">Practice this week</div>
        <div className="rs-text">{g.practice}</div>
      </Box>
    </>
  );
}

export function GuidePage({ id }: { id: string }) {
  const res = useApi<MessageGuideDto>(`/guides/${id}`);
  const g = res.data;
  if (!g) return <Sub back="/resources/library" title="Message guide"><Pending error={res.error} retry={res.reload} /></Sub>;
  return (
    <Sub back="/resources/library" eyebrow={`Message guide · ${g.scripture}`} title={g.title}>
      <div className="rs-sm">{dayOf(g.preachedOn)}{g.status === "published" ? " · Reviewed and approved" : " · Not published yet"}</div>
      <GuideBody g={g} />
      <Go href={journalHref("reflection", g.title, `${g.reflect.map((q) => `${q}\n`).join("\n")}\n`)}>Reflect in Journal</Go>
      <Go href={journalHref("task", g.practice, `From ${g.title} (${g.scripture})`)} kind="line">Add practice to my tasks</Go>
    </Sub>
  );
}
