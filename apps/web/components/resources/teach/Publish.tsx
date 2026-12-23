"use client";
// Library publishing, message guides, and certificate designs and records.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { naira, CERT_HEADINGS, CERT_LAYOUTS, CertConfigSchema, RESOURCE_CATEGORIES, type CertConfig, type CertDesignDto, type CertificateDto, type LibraryFileDto, type LibraryScope, type MessageGuideDto, type ResourceDto, type ResourceKind, type ResourceListDto, type TeachHomeDto } from "@daveup/shared";
import { api, useApi } from "@/lib/api";
import { certificatePdf } from "@/lib/certificatePdf";
import { ACCENTS, Sheet, checkUrl } from "../Certificate";
import { GuideBody, TYPE_ICON, sourceOf } from "../Library";
import { Area, Box, Btn, Check, Go, Input, Pending, Row, Select, Sub, TextBtn, dayOf, plural, useMsg } from "../kit";
import { FileBtn, Save, SaleFields, T, useSale } from "./common";

const GUIDE_TAG = { pending: ["In review", "wn"], returned: ["Returned", "er"], published: ["Live", "ok"] } as const;

export function LibraryAdmin() {
  const list = useApi<ResourceListDto>("/resources");
  const guides = useApi<MessageGuideDto[]>("/guides");
  const home = useApi<TeachHomeDto>("/teach");
  const d = list.data;
  if (!d) return <Sub back={T} title="Library publishing"><Pending error={list.error} retry={list.reload} /></Sub>;
  const mine = d.resources.filter((r) => r.canEdit);
  const canAdd = d.rights.org || d.rights.daveup;
  const own = (guides.data ?? []).filter((g) => g.mine || home.data?.admin);
  return (
    <Sub back={T} eyebrow={d.rights.orgName ?? "DaveUp"} title="Library publishing">
      <div className="rs-g2">
        {canAdd && <Go href={`${T}/library/new`}>Add item</Go>}
        {home.data?.scope === "org" && <Go href={`${T}/guides/new`} kind="line">New guide</Go>}
      </div>
      {!canAdd && <div className="rs-sm">Administrators add videos, files and links. You can write message guides.</div>}
      <h2>Published and drafts</h2>
      {own.map((g) => <Row key={g.id} icon="book" title={g.title} sub={`Message guide · ${dayOf(g.preachedOn)}`} tag={GUIDE_TAG[g.status][0]} tone={GUIDE_TAG[g.status][1]} href={`${T}/guides/${g.id}`} />)}
      {mine.map((r) => <Row key={r.id} icon={TYPE_ICON[r.type]} title={r.title} sub={`${r.type} · ${r.scope === "daveup" ? "Every organization" : "All members"}${r.sale ? ` · ${naira(r.sale.amountKobo)}` : ""}`} tag={r.offSale ? "Off sale" : "Live"} tone={r.offSale ? "wn" : "ok"} href={`${T}/library/${r.id}`} />)}
      {own.length + mine.length === 0 && <Box>Nothing published yet.</Box>}
    </Sub>
  );
}

export function LibraryEdit({ id }: { id: string }) {
  const list = useApi<ResourceListDto>("/resources");
  const d = list.data;
  if (!d) return <Sub back={`${T}/library`} title="Library item"><Pending error={list.error} retry={list.reload} /></Sub>;
  const r = d.resources.find((x) => x.id === id) ?? null;
  if (id !== "new" && !r?.canEdit) return <Sub back={`${T}/library`} title="Library item"><Box>This item is no longer in the Library.</Box></Sub>;
  return <ItemForm list={d} r={r} />;
}

type ItemType = "Video" | "Audio" | "Document" | "Image" | "Link";
const ACCEPT: Partial<Record<ItemType, string>> = { Video: "video/*", Audio: "audio/*", Image: "image/*" };
function ItemForm({ list, r }: { list: ResourceListDto; r: ResourceDto | null }) {
  const router = useRouter();
  const m = useMsg();
  const [type, setType] = useState<ItemType>(r ? r.type : "Video");
  const [scope, setScope] = useState<LibraryScope>(r?.scope ?? (list.rights.org ? "org" : "daveup"));
  const [title, setTitle] = useState(r?.title ?? "");
  const [about, setAbout] = useState(r?.description ?? "");
  const [cat, setCat] = useState(r?.category ?? "General");
  const [file, setFile] = useState<LibraryFileDto | null>(r?.file ?? null);
  const [url, setUrl] = useState(r?.url ?? "");
  const [byLink, setByLink] = useState(r ? !!r.url : false);
  const [rights, setRights] = useState(!!r);
  const [sure, setSure] = useState(false);
  const price = useSale(r?.sale ?? null);
  const linkable = type === "Video";
  const asLink = type === "Link" || (linkable && byLink);
  const ready = !!title.trim() && rights && (scope !== "org" || price.ready) && (asLink ? /^https?:\/\/\S+\.\S+/.test(url) : !!file);
  const save = () =>
    m.run(async () => {
      const kind: ResourceKind = type === "Link" ? "link" : asLink ? "video" : "file";
      const body = { title, description: about || null, category: cat, kind, url: asLink ? url.trim() : null, fileId: asLink ? null : file!.id, scope, ...(scope === "org" && price.changed ? { sale: price.value } : {}) };
      await api(r ? `/resources/${r.id}` : "/resources", { method: r ? "PUT" : "POST", body });
      router.push(`${T}/library`);
    });
  return (
    <Sub back={`${T}/library`} eyebrow="Library publishing" title={r ? "Manage item" : "Add item"}>
      <div className={list.rights.org && list.rights.daveup ? "rs-g2" : undefined}>
        <Select label="Type" value={type} options={["Video", "Audio", "Document", "Image", "Link"]} onChange={(e) => setType(e.target.value as ItemType)} />
        {list.rights.org && list.rights.daveup && <Select label="Who can see it" value={scope} disabled={!!r} options={[["org", `All members of ${list.rights.orgName}`], ["daveup", "Every organization"]]} onChange={(e) => setScope(e.target.value as LibraryScope)} />}
      </div>
      <Input label="Title" maxLength={160} value={title} onChange={(e) => setTitle(e.target.value)} />
      <Area label="Description" rows={2} maxLength={2000} value={about} onChange={(e) => setAbout(e.target.value)} />
      <Select label="Category" value={cat} options={[...new Set([...RESOURCE_CATEGORIES, cat])]} onChange={(e) => setCat(e.target.value)} />
      {linkable && <Select label="Video source" value={byLink ? "link" : "file"} options={[["file", "Upload a file"], ["link", "Web link"]]} onChange={(e) => setByLink(e.target.value === "link")} />}
      {asLink ? <Input label="Web address" type="url" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} /> : <FileBtn scope={scope} file={file} set={setFile} accept={ACCEPT[type]}>Add file (up to 50 MB)</FileBtn>}
      {scope === "org" && <SaleFields s={price} label="Access" />}
      {scope === "org" && price.paid && type === "Link" && <div className="rs-sm">Buyers get the web address. Anyone they give it to can open the website too, so check that it has its own sign-in.</div>}
      <Check on={rights} set={setRights}>We have the right to share this{price.paid ? ", and to sell it" : ""}</Check>
      {m.view}
      <Save ready={ready} busy={m.busy} need={`Needs a title, a ${asLink ? "web address" : "file"} and your rights confirmation.${scope === "org" && !price.ready ? ` ${price.need}` : ""}`} onClick={() => void save()}>{r ? "Save changes" : "Publish"}</Save>
      {r?.sale && (
        <TextBtn disabled={m.busy} onClick={() => void m.run(async () => (await api(`/resources/${r.id}/off-sale`, { method: "PUT", body: { off: !r.offSale } }), router.push(`${T}/library`)))}>
          {r.offSale ? "Put back on sale" : "Take off sale (buyers keep it, nobody else sees it)"}
        </TextBtn>
      )}
      {r &&
        (sure ? (
          <Box>
            <div>Remove this from the Library? {r.file ? "Its file is removed too." : ""}</div>
            <div className="rs-g2">
              <Btn kind="danger" disabled={m.busy} onClick={() => void m.run(async () => (await api(`/resources/${r.id}`, { method: "DELETE" }), router.push(`${T}/library`)))}>Remove</Btn>
              <Btn kind="line" onClick={() => setSure(false)}>Keep it</Btn>
            </div>
          </Box>
        ) : (
          <TextBtn style={{ color: "var(--er)" }} onClick={() => setSure(true)}>Remove from {sourceOf(r, list.rights.orgName)} Library</TextBtn>
        ))}
    </Sub>
  );
}

// ---- Message guides ----

export function GuideAdmin({ id }: { id: string }) {
  const res = useApi<MessageGuideDto>(id === "new" ? null : `/guides/${id}`);
  const home = useApi<TeachHomeDto>("/teach");
  const [editing, setEditing] = useState(false);
  const back = `${T}/library`;
  if (id !== "new" && !res.data) return <Sub back={back} title="Message guide"><Pending error={res.error} retry={res.reload} /></Sub>;
  const g = res.data;
  if (g && !editing && (home.data?.admin || g.status === "published")) return <GuideReview g={g} set={res.setData} admin={!!home.data?.admin} edit={() => setEditing(true)} />;
  return <GuideForm key={g?.id ?? "new"} g={g} />;
}

function GuideForm({ g }: { g: MessageGuideDto | null }) {
  const router = useRouter();
  const m = useMsg();
  const [f, setF] = useState({ title: g?.title ?? "", scripture: g?.scripture ?? "", preachedOn: g?.preachedOn ?? "", summary: g?.summary ?? "", r1: g?.reflect[0] ?? "", r2: g?.reflect[1] ?? "", practice: g?.practice ?? "" });
  const [rights, setRights] = useState(!!g);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const ready = rights && !!(f.title.trim() && f.scripture.trim() && f.preachedOn && f.summary.trim() && f.r1.trim() && f.practice.trim());
  const save = () =>
    m.run(async () => {
      const { r1, r2, ...rest } = f;
      await api(g ? `/guides/${g.id}` : "/guides", { method: g ? "PUT" : "POST", body: { ...rest, reflect: [r1, r2].filter((x) => x.trim()) } });
      router.push(`${T}/library`);
    });
  return (
    <Sub back={`${T}/library`} eyebrow="Library publishing" title="Message guide">
      {g?.status === "returned" && g.note && <Box><div className="rs-eye" style={{ color: "var(--wn)" }}>From the reviewer</div><div className="rs-text">{g.note}</div></Box>}
      <Input label="Title" maxLength={160} value={f.title} onChange={set("title")} />
      <div className="rs-g2">
        <Input label="Scripture reference" maxLength={160} value={f.scripture} onChange={set("scripture")} />
        <Input label="Message date" type="date" value={f.preachedOn} onChange={set("preachedOn")} />
      </div>
      <Area label="In short" maxLength={2000} value={f.summary} onChange={set("summary")} />
      <Input label="Reflection question 1" maxLength={500} value={f.r1} onChange={set("r1")} />
      <Input label="Reflection question 2 (optional)" maxLength={500} value={f.r2} onChange={set("r2")} />
      <Area label="Practice this week" rows={2} maxLength={1000} value={f.practice} onChange={set("practice")} />
      <Check on={rights} set={setRights}>The speaker agreed, and we may share this</Check>
      {m.view}
      <Save ready={ready} busy={m.busy} need="Complete the required fields and confirm permission." onClick={() => void save()}>Send for review</Save>
    </Sub>
  );
}

function GuideReview({ g, set, admin, edit }: { g: MessageGuideDto; set: (g: MessageGuideDto) => void; admin: boolean; edit: () => void }) {
  const router = useRouter();
  const m = useMsg();
  const [note, setNote] = useState("");
  const review = (approve: boolean) => {
    if (!approve && !note.trim()) return m.say("Write a comment before returning it.", true);
    void m.run(async () => {
      set(await api<MessageGuideDto>(`/guides/${g.id}/review`, { method: "POST", body: { approve, note } }));
      return approve ? "Approved and published to the Library." : "Returned with your comment.";
    });
  };
  return (
    <Sub back={`${T}/library`} eyebrow={`${g.scripture} · From ${g.author}`} title={g.status === "published" ? g.title : `Review: ${g.title}`}>
      <GuideBody g={g} />
      {g.status === "pending" && admin && (
        <>
          <div className="rs-sm">Check Scripture quotes against the source before approving.</div>
          <Area label="Comment" maxLength={1000} value={note} onChange={(e) => (setNote(e.target.value), m.say(""))} />
        </>
      )}
      {m.view}
      {g.status === "pending" && admin && (
        <>
          <Btn disabled={m.busy} onClick={() => review(true)}>Approve and publish</Btn>
          <Btn kind="line" disabled={m.busy} onClick={() => review(false)}>Return to writer</Btn>
        </>
      )}
      {(g.mine || admin) && (
        <div className="rs-g2">
          <TextBtn onClick={edit}>Edit (goes back to review)</TextBtn>
          <TextBtn style={{ color: "var(--er)" }} onClick={() => window.confirm(`Delete "${g.title}"?`) && void m.run(async () => (await api(`/guides/${g.id}`, { method: "DELETE" }), router.push(`${T}/library`)))}>Delete</TextBtn>
        </div>
      )}
    </Sub>
  );
}

// ---- Certificates ----

const SAMPLE = { personName: "Learner's name", courseTitle: "the course name", completedOn: new Date().toLocaleDateString("en-CA"), steps: 7, code: "DU-0000-0000" };

export function Designs() {
  const list = useApi<CertDesignDto[]>("/teach/designs");
  const home = useApi<TeachHomeDto>("/teach");
  if (!list.data) return <Sub back={T} title="Certificate designs"><Pending error={list.error} retry={list.reload} /></Sub>;
  const admin = !!home.data?.admin;
  return (
    <Sub back={T} eyebrow={home.data?.orgName ?? "DaveUp"} title="Certificate designs">
      {list.data.map((d) => <Row key={d.id} icon="award" title={d.name} sub={`${d.config.layout[0]!.toUpperCase()}${d.config.layout.slice(1)} · Chosen by ${plural(d.courses, "course")}`} tag={d.isDefault ? "Default" : null} href={admin ? `${T}/designs/${d.id}` : undefined} />)}
      {list.data.length === 0 && <Box>Until you add a design, certificates use the DaveUp classic layout.</Box>}
      {admin && (
        <>
          <Go href={`${T}/designs/new`}>New design</Go>
          <h2>Manage</h2>
          <Row icon="folder" title="Issued certificates" sub="Find, correct or revoke" href={`${T}/issued`} />
        </>
      )}
    </Sub>
  );
}

export function DesignEdit({ id }: { id: string }) {
  const list = useApi<CertDesignDto[]>("/teach/designs");
  const home = useApi<TeachHomeDto>("/teach");
  if (!list.data || !home.data) return <Sub back={`${T}/designs`} title="Design certificate"><Pending error={list.error ?? home.error} retry={list.reload} /></Sub>;
  return <DesignForm d={list.data.find((x) => x.id === id) ?? null} first={list.data.length === 0} issuer={home.data.orgName ?? "DaveUp"} />;
}

function DesignForm({ d, first, issuer }: { d: CertDesignDto | null; first: boolean; issuer: string }) {
  const router = useRouter();
  const m = useMsg();
  const [name, setName] = useState(d?.name ?? (first ? "Organization default" : ""));
  const [c, setC] = useState<CertConfig>(d?.config ?? CertConfigSchema.parse({}));
  const [def, setDef] = useState(d?.isDefault ?? first);
  const [signers, setSigners] = useState([0, 1].map((i) => ({ name: d?.config.signers[i]?.name ?? "", title: d?.config.signers[i]?.title ?? "", ok: !!d?.config.signers[i] })));
  const set = (x: Partial<CertConfig>) => setC({ ...c, ...x });
  const signer = (i: number, x: object) => setSigners(signers.map((s, k) => (k === i ? { ...s, ...x } : s)));
  const named = signers.filter((s) => s.name.trim());
  const config: CertConfig = { ...c, line: c.line.trim() || "has completed", signers: named.map((s) => ({ name: s.name.trim(), title: s.title.trim() })) };
  const signersOk = named.every((s) => s.title.trim() && s.ok);
  const sample = { ...SAMPLE, issuer };
  const save = () => m.run(async () => (await api(d ? `/teach/designs/${d.id}` : "/teach/designs", { method: d ? "PUT" : "POST", body: { name, config, isDefault: def } }), router.push(`${T}/designs`)));
  return (
    <Sub back={`${T}/designs`} eyebrow="Live preview" title="Design certificate">
      <Sheet d={config} c={sample} />
      <Input label="Design name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
      <Select label="Layout" value={c.layout} options={CERT_LAYOUTS.map((l): [string, string] => [l, l[0]!.toUpperCase() + l.slice(1)])} onChange={(e) => set({ layout: e.target.value as CertConfig["layout"] })} />
      <div className="rs-g4" role="group" aria-label="Accent colour">
        {ACCENTS.map(([label, hex]) => (
          <button key={hex} type="button" aria-pressed={c.accent === hex} style={{ minHeight: 44, borderRadius: 12, border: `3px solid ${c.accent === hex ? "var(--rac)" : "var(--rln)"}`, background: hex, color: "#fff", fontSize: 12, fontWeight: 800 }} onClick={() => set({ accent: hex })}>{label}</button>
        ))}
      </div>
      <Select label="Heading" value={c.heading} options={[...CERT_HEADINGS]} onChange={(e) => set({ heading: e.target.value as CertConfig["heading"] })} />
      <Input label="Line before the course name" maxLength={80} value={c.line} onChange={(e) => set({ line: e.target.value })} />
      <Check on={c.showDate} set={(showDate) => set({ showDate })}>Show completion date</Check>
      <Check on={c.showSteps} set={(showSteps) => set({ showSteps })}>Show number of steps</Check>
      {signers.map((s, i) => (
        <div key={i} style={{ display: "contents" }}>
          <h2>Signer {i + 1} (optional)</h2>
          <div className="rs-g2">
            <Input label="Full name" maxLength={80} value={s.name} onChange={(e) => signer(i, { name: e.target.value, ok: false })} />
            <Input label="Title" maxLength={80} value={s.title} onChange={(e) => signer(i, { title: e.target.value })} />
          </div>
          {s.name.trim() && <Check on={s.ok} set={(ok) => signer(i, { ok })}>This person agreed to sign these certificates</Check>}
        </div>
      ))}
      <Check on={def} disabled={d?.isDefault || first} set={setDef}>Use this as the default design</Check>
      <div className="rs-sm">Changes apply to certificates issued from now on. Certificates already issued do not change.</div>
      <Btn kind="line" disabled={m.busy} onClick={() => void m.run(async () => (await certificatePdf(config, sample, checkUrl(sample.code), true), "Test PDF marked SAMPLE downloaded."))}>Download test PDF</Btn>
      {m.view}
      <Save ready={!!name.trim() && signersOk} busy={m.busy} need={signersOk ? "Name the design." : "Each named signer needs a title and agreement."} onClick={() => void save()}>Save design</Save>
    </Sub>
  );
}

export function Issued({ id }: { id?: string }) {
  const list = useApi<CertificateDto[]>("/teach/certificates");
  const [q, setQ] = useState("");
  const back = id ? `${T}/issued` : `${T}/designs`;
  if (!list.data) return <Sub back={back} title="Issued certificates"><Pending error={list.error} retry={list.reload} /></Sub>;
  const one = id && list.data.find((c) => c.id === id);
  if (one) return <IssuedOne key={one.id} c={one} />;
  const shown = list.data.filter((c) => `${c.personName} ${c.courseTitle} ${c.code}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <Sub back={back} eyebrow={plural(list.data.length, "certificate")} title="Issued certificates">
      <Input label="Search name, course or code" type="search" value={q} onChange={(e) => setQ(e.target.value)} />
      {shown.map((c) => <Row key={c.id} icon="award" title={c.personName} sub={`${c.courseTitle} · ${c.code}`} tag={c.revoked ? "Revoked" : "Valid"} tone={c.revoked ? "er" : "ok"} href={c.revoked ? undefined : `${T}/issued/${c.id}`} />)}
      {shown.length === 0 && <Box>{list.data.length ? "No certificate matches." : "Certificates appear here as learners finish courses."}</Box>}
    </Sub>
  );
}

function IssuedOne({ c }: { c: CertificateDto }) {
  const m = useMsg();
  const [name, setName] = useState(c.personName);
  const [why, setWhy] = useState("");
  const [sure, setSure] = useState(false);
  const [done, setDone] = useState(c.revoked);
  useEffect(() => setDone(c.revoked), [c.revoked]);
  return (
    <Sub back={`${T}/issued`} eyebrow={`${c.courseTitle} · ${c.code}`} title={c.personName}>
      <Sheet d={c.design} c={c} />
      {m.view}
      {!done && (
        <>
          <Box>
            <div className="rs-eye">Wrong name?</div>
            <div>A corrected certificate is issued with a new code. The old one is revoked.</div>
            <Input label="Correct name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
            <Btn kind="line" disabled={m.busy || name.trim().length < 2 || name.trim() === c.personName} onClick={() => void m.run(async () => { const f = await api<CertificateDto>(`/teach/certificates/${c.id}/reissue`, { method: "POST", body: { personName: name } }); setDone(true); return `Reissued with the code ${f.code}.`; })}>Correct and reissue</Btn>
          </Box>
          <Box>
            <div className="rs-eye" style={{ color: "var(--er)" }}>Revoke</div>
            <div>The holder is told. The reason is kept in a private record.</div>
            <Area label="Reason" maxLength={500} value={why} onChange={(e) => setWhy(e.target.value)} />
            <Check on={sure} set={setSure}>I am authorised to revoke this certificate</Check>
            <Btn kind="danger" disabled={m.busy || !sure || why.trim().length < 3} onClick={() => void m.run(async () => (await api(`/teach/certificates/${c.id}/revoke`, { method: "POST", body: { reason: why } }), setDone(true), "Revoked. The check page now shows Revoked."))}>Revoke certificate</Btn>
          </Box>
        </>
      )}
    </Sub>
  );
}
