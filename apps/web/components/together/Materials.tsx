"use client";
// Materials in an entry (files, recordings, videos and links), adding them,
// and reading one with your own notes linked to a page or a moment.
import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { embedUrl, type JournalEntryDetailDto, type JournalFileDto, type JournalStorageDto, type MaterialDetailDto, type MaterialDto, type MaterialKind } from "@daveup/shared";
import { api, useApi } from "@/lib/api";
import { Area, Bar, Box, Btn, Check, Go, Input, Row, Select, journalHref, plural, useMsg, type IconName } from "../resources/kit";
import { Confirm, FilePick, Page, Seg, Wait, sizeOf } from "./kit";

const ICON: Record<MaterialKind, IconName> = { file: "reading", audio: "audio", video: "video", link: "link" };
const KIND: Record<MaterialKind, string> = { file: "File", audio: "Audio", video: "Video", link: "Web link" };
const clock = (s: number) => `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ""}${String(Math.floor((s % 3600) / 60)).padStart(s >= 3600 ? 2 : 1, "0")}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** The list inside an entry. */
export function EntryMaterials({ entryId, canAdd }: { entryId: string; canAdd: boolean }) {
  const res = useApi<MaterialDto[]>(`/journal/${entryId}/materials`);
  const rows = res.data ?? [];
  if (!canAdd && !rows.length) return null;
  return (
    <div className="rs" style={{ animation: "none" }}>
      {rows.length > 0 && <h2>Materials</h2>}
      {rows.map((m) => (
        <Row key={m.id} icon={ICON[m.kind]} title={m.title} sub={[m.speaker, KIND[m.kind], m.size && sizeOf(m.size), m.notes && plural(m.notes, "note")].filter(Boolean).join(" · ")} href={`/journal/materials/entry/${m.id}?back=/journal/${canAdd ? "" : "shared/"}${entryId}`} />
      ))}
      {canAdd && <Row icon="folder" title="+ Materials" sub="File, audio, video or link" href={`/journal/materials/add/${entryId}`} />}
    </div>
  );
}

interface LibFile { id: string; title: string; name: string; mime: string; size: number; url: string }
export const kindOfMime = (mime: string): MaterialKind => (mime.startsWith("audio/") ? "audio" : mime.startsWith("video/") ? "video" : "file");

/** Choose a file already in Resources: linked, not copied. */
export function LibraryPick({ value, onPick }: { value: string | null; onPick: (f: LibFile) => void }) {
  const res = useApi<LibFile[]>("/materials/library");
  const [q, setQ] = useState("");
  if (!res.data) return <Wait error={res.error} retry={res.reload} />;
  const found = res.data.filter((f) => `${f.title} ${f.name}`.toLowerCase().includes(q.toLowerCase())).slice(0, 30);
  return (
    <>
      <Input label="Search resources" placeholder="Title" value={q} onChange={(e) => setQ(e.target.value)} />
      {found.map((f) => (
        <button key={f.id} type="button" className="rs-opt" aria-pressed={value === f.id} onClick={() => onPick(f)}>
          <span>{f.title}<br /><span className="rs-sm">{f.name} · {sizeOf(f.size)}</span></span>
          {value === f.id && <small>Selected</small>}
        </button>
      ))}
      {!found.length && <div className="jr-empty">{res.data.length ? "Nothing matches." : "The Resources library has no files yet."}</div>}
      <div className="rs-mut">This links to the original. It is not copied and does not use your storage. Library access rules still apply.</div>
    </>
  );
}

export function AddMaterial({ entryId }: { entryId: string }) {
  const router = useRouter();
  const entry = useApi<JournalEntryDetailDto>(`/journal/${entryId}`);
  const [source, setSource] = useState<MaterialKind | "library">("file");
  const [file, setFile] = useState<JournalFileDto | null>(null);
  const [lib, setLib] = useState<LibFile | null>(null);
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [speaker, setSpeaker] = useState("");
  const [session, setSession] = useState("");
  const [ok, setOk] = useState(false);
  const m = useMsg();
  const back = `/journal/${entryId}`;
  if (!entry.data) return <Page back="/journal" title="Add material"><Wait error={entry.error} retry={entry.reload} /></Page>;
  const sessions = entry.data.entry.details.sessions ?? [];
  const web = source === "video" || source === "link";
  const ready = !!title.trim() && ok && (source === "library" ? !!lib : web || (source === "audio" && url) ? /^https?:\/\/\S+\.\S+/.test(url.trim()) : !!file);
  const save = () => m.run(async () => {
    const kind: MaterialKind = source === "library" ? kindOfMime(lib!.mime) : file && !web ? (source === "audio" ? "audio" : kindOfMime(file.mime)) : source;
    await api(`/journal/${entryId}/materials`, { method: "POST", body: { kind, title: title.trim(), speaker: speaker.trim(), sessionId: session || null, ...(source === "library" ? { libraryId: lib!.id } : file && !web ? { fileId: file.id } : { url: url.trim() }) } });
    router.push(back);
  });
  const name = (n: string) => !title && setTitle(n.replace(/\.\w+$/, "").slice(0, 120));
  return (
    <Page close={back} eyebrow="To this note, event or session" title="Add material">
      <Seg label="Source" value={source} options={[["file", "File"], ["audio", "Audio"], ["video", "Video"], ["link", "Link"], ["library", "Library"]]} onChange={(s) => (setSource(s), setFile(null), setUrl(""))} />
      {(source === "file" || source === "audio") && !url && <FilePick file={file} set={(f) => (setFile(f), f && name(f.name))} accept={source === "audio" ? "audio/*" : undefined}>Choose file</FilePick>}
      {source !== "file" && source !== "library" && !file && <Input label={source === "audio" ? "Or web address" : "Web address"} type="url" inputMode="url" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />}
      {source === "library" && <LibraryPick value={lib?.id ?? null} onPick={(f) => (setLib(f), name(f.title))} />}
      <Input label="Material title" placeholder="Presentation slides" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
      <Input label="Speaker, trainer or facilitator" placeholder="Add a name" maxLength={120} value={speaker} onChange={(e) => setSpeaker(e.target.value)} />
      {sessions.length > 0 && <Select label="Add to" value={session} onChange={(e) => setSession(e.target.value)} options={[["", "The whole note"], ...sessions.map((s): [string, string] => [s.id, s.title])]} />}
      <Check on={ok} set={setOk}>I have permission to save this material, including any recording.</Check>
      {m.view}
      <Btn disabled={!ready || m.busy} onClick={() => void save()}>Add material</Btn>
    </Page>
  );
}

/** One material, and my notes on it. The same screen serves entries and official events. */
export function Reader({ from, id }: { from: "entry" | "event"; id: string }) {
  const q = useSearchParams();
  const router = useRouter();
  const back = /^\/(?!\/)/.test(q.get("back") ?? "") ? q.get("back")! : "/journal";
  const res = useApi<MaterialDetailDto>(`/materials/${from}/${id}`);
  const [tab, setTab] = useState<"material" | "notes">("material");
  const [note, setNote] = useState("");
  const [page, setPage] = useState("1");
  const [go, setGo] = useState(1);
  const [stamp, setStamp] = useState("");
  const [now, setNow] = useState(0);
  const [len, setLen] = useState(0);
  const [rate, setRate] = useState(1);
  const media = useRef<HTMLMediaElement | null>(null);
  const m = useMsg();
  useEffect(() => { if (media.current) media.current.playbackRate = rate; }, [rate]);
  const d = res.data;
  if (!d) return <Page back={back} title="Material"><Wait error={res.error} retry={res.reload} back={back} /></Page>;
  const pdf = !d.external && d.mime === "application/pdf";
  const image = !d.external && !!d.mime?.startsWith("image/");
  const plays = !d.external && (d.kind === "audio" || d.kind === "video");
  const embed = d.external ? embedUrl(d.url) : null;
  const timed = plays || d.kind === "audio" || d.kind === "video" || !!embed;
  // "12:45" or "1:02:45" typed for a player this page cannot read.
  const typed = stamp.trim() ? stamp.trim().split(":").reduce((t, x) => t * 60 + Number(x), 0) : null;
  const seconds = !timed ? null : plays ? Math.floor(now) : typed !== null && Number.isFinite(typed) ? Math.round(typed) : null;
  const seek = (s: number) => { if (media.current) { media.current.currentTime = s; void media.current.play().catch(() => {}); } };
  const save = () => m.run(async () => { res.setData(await api<MaterialDetailDto>(`/materials/${from}/${id}/notes`, { method: "POST", body: { body: note.trim(), page: pdf ? go : null, seconds } })); setNote(""); return "Note saved"; });
  const where = pdf ? `page ${go}` : seconds !== null ? clock(seconds) : "";
  const notes = (
    <>
      {d.notes.map((n) => (
        <Box key={n.id}>
          {(n.page || n.seconds !== null) && (
            <button type="button" className="rs-link" style={{ justifyContent: "flex-start", minHeight: 32 }} onClick={() => (n.page ? (setGo(n.page), setPage(String(n.page)), setTab("material")) : seek(n.seconds!))}>{n.page ? `Page ${n.page}` : clock(n.seconds!)}</button>
          )}
          <div className="jr-pre">{n.body}</div>
          {n.version !== null && d.version !== null && n.version < d.version && <div className="rs-sm">Written on version {n.version}</div>}
          <div className="jr-act">
            <button type="button" onClick={() => router.push(journalHref("reflection", d.title, n.body))}>Make takeaway</button>
            <button type="button" onClick={() => router.push(journalHref("task", n.body.split("\n")[0]!, n.body))}>Make task</button>
            <button type="button" onClick={() => void m.run(async () => res.setData(await api<MaterialDetailDto>(`/materials/${from}/${id}/notes/${n.id}`, { method: "DELETE" })))}>Delete</button>
          </div>
        </Box>
      ))}
      {!d.notes.length && <div className="jr-empty">No notes yet. Only you can read what you write here.</div>}
    </>
  );
  const add = (
    <>
      {timed && !plays && <Input label="Time in the recording (optional)" placeholder="12:45" inputMode="numeric" value={stamp} onChange={(e) => setStamp(e.target.value.replace(/[^\d:]/g, ""))} />}
      <Area label={where ? `New note · linked to ${where}` : "New note"} rows={3} maxLength={4000} placeholder="Type your note" value={note} onChange={(e) => setNote(e.target.value)} />
      {m.view}
      <Btn disabled={!note.trim() || m.busy} onClick={() => void save()}>{where ? `Add note ${pdf ? "on" : "at"} ${where}` : "Save note"}</Btn>
    </>
  );
  return (
    <Page back={back} eyebrow={[pdf ? "PDF" : KIND[d.kind], d.speaker, d.external ? "Needs internet" : d.download ? "" : "View only", d.version && d.version > 1 ? `Version ${d.version}` : ""].filter(Boolean).join(" · ")} title={d.title}>
      {(pdf || image) && <Seg label="Show" value={tab} options={[["material", "Material"], ["notes", `Notes${d.notes.length ? ` · ${d.notes.length}` : ""}`]]} onChange={setTab} />}
      {pdf && tab === "material" && (
        <>
          <iframe key={go} className="jr-frame" title={d.title} src={`${d.url}#page=${go}`} />
          <div className="jr-line">
            <Btn kind="line" aria-label="Previous page" disabled={go < 2} onClick={() => (setGo(go - 1), setPage(String(go - 1)))}>‹</Btn>
            <label className="mid rs-sm" style={{ display: "flex", alignItems: "center", gap: 8, justifyContent: "center" }}>
              Page <input style={{ width: 72, textAlign: "center" }} inputMode="numeric" value={page} onChange={(e) => setPage(e.target.value.replace(/\D/g, ""))} onBlur={() => setGo(Math.min(5000, Math.max(1, Number(page) || 1)))} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
            </label>
            <Btn kind="line" aria-label="Next page" onClick={() => (setGo(go + 1), setPage(String(go + 1)))}>›</Btn>
          </div>
        </>
      )}
      {image && tab === "material" && <img className="jr-photo" style={{ maxHeight: "none", objectFit: "contain" }} src={d.url} alt={d.title} />}
      {plays && d.kind === "video" && <div className="rs-video"><video ref={(el) => void (media.current = el)} src={d.url} controls playsInline preload="metadata" onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)} /></div>}
      {plays && d.kind === "audio" && (
        <Box>
          <audio ref={(el) => void (media.current = el)} src={d.url} preload="metadata" controls onLoadedMetadata={(e) => setLen(Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : 0)} onTimeUpdate={(e) => setNow(e.currentTarget.currentTime)} />
          <Bar value={Math.round(now)} max={Math.round(len)} label="Played" />
          <div className="jr-line rs-sm"><span className="mid">{clock(now)}</span><span>{len ? clock(len) : ""}</span></div>
        </Box>
      )}
      {plays && (
        <div className="rs-g3">
          <Btn kind="line" onClick={() => seek(Math.max(0, now - 15))}>Back 15s</Btn>
          <Btn kind="line" onClick={() => seek(now + 15)}>Ahead 15s</Btn>
          <Btn kind="line" aria-label={`Speed ${rate}`} onClick={() => setRate(rate >= 2 ? 1 : rate + 0.25)}>{rate}×</Btn>
        </div>
      )}
      {embed && <div className="rs-video"><iframe src={embed} title={d.title} allow="encrypted-media; picture-in-picture; fullscreen" allowFullScreen /></div>}
      {d.external ? (
        <Box>
          <b>{new URL(d.url).hostname}</b>
          <div className="rs-mut">The site controls access, so you may need to sign in there. Page content is not saved offline.</div>
          <Go href={d.url} kind="line">Open in browser</Go>
        </Box>
      ) : !pdf && !image && !plays ? (
        <Box>
          <b>This kind of file opens outside DaveUp</b>
          <div className="rs-mut">{d.download ? "Download it, then keep your notes here." : "It is view only, and browsers cannot show this kind. Ask the organizer to allow downloads, or to share a PDF."}</div>
        </Box>
      ) : null}
      {!d.external && d.download && <Go href={`${d.url}${d.url.includes("inline=1") ? "" : "&save=1"}`.replace("inline=1", "inline=0")} kind="line">Download</Go>}
      {(tab === "notes" || (!pdf && !image)) && <>{notes}{add}</>}
      {(pdf || image) && tab === "material" && <Btn onClick={() => setTab("notes")}>{pdf ? `Add note on page ${go}` : "Add note"}</Btn>}
      {from === "entry" && !back.includes("/shared/") && <Confirm label="Remove this material" title="Remove this material?" text="Its notes are removed too. The file stays in your storage until you delete it there." yes="Remove" onYes={async () => { await api(`/materials/${id}`, { method: "DELETE" }); router.replace(back); }} />}
    </Page>
  );
}

/** Storage: how much is used, and the largest files first. */
export function Storage() {
  const res = useApi<JournalStorageDto>("/journal-files");
  const [gone, setGone] = useState<string[]>([]);
  const s = res.data;
  if (!s) return <Page back="/journal" title="Storage"><Wait error={res.error} retry={res.reload} /></Page>;
  const pct = Math.round((s.used / s.limit) * 100);
  return (
    <Page back="/journal" eyebrow="Your Journal files" title="Storage and limits" big>
      <Box>
        <b>{sizeOf(s.used)} of {sizeOf(s.limit)} used</b>
        <Bar value={s.used} max={s.limit} label="Storage used" />
        <div className="rs-mut">{pct >= 100 ? "Storage is full. New uploads are paused. Text still saves, and nothing is deleted." : pct >= 80 ? "Almost full. Review large files." : "Photos, recordings and files you add. Text does not count."}</div>
      </Box>
      {s.files.filter((f) => !gone.includes(f.id)).map((f) => (
        <Box key={f.id}>
          <a href={f.url} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 700, overflowWrap: "anywhere" }}>{f.name}</a>
          <div className="rs-sm">{sizeOf(f.size)}</div>
          <Confirm label="Delete file" title="Delete this file?" text="It is removed from every entry, board, project and event that uses it. This cannot be undone." yes="Delete for good" onYes={async () => { await api(`/journal-files/${f.id}`, { method: "DELETE" }); setGone([...gone, f.id]); void res.reload(); }} />
        </Box>
      ))}
      {!s.files.length && <div className="jr-empty">No files yet.</div>}
    </Page>
  );
}
