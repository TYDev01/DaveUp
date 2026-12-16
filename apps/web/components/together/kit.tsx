"use client";
// Building blocks for the shared Journal screens: the design's segmented
// tabs, chips, people, comments, uploads and confirmations.
import Link from "next/link";
import { useRef, useState, type ReactNode } from "react";
import { FILE_MAX_BYTES, type CommentDto, type JournalFileDto, type LibraryUploadTicketDto, type MemberDto, type ShareTarget } from "@daveup/shared";
import { api, ApiError, useApi } from "@/lib/api";
import { Box, Btn, Go, Ico, Loading, TextBtn, useMsg } from "../resources/kit";
import "./jr.css";

export const X = "M6 6l12 12M18 6L6 18";
const BACK = "M15 6l-6 6 6 6";
export const MORE = "M5 12h.01M12 12h.01M19 12h.01";

/** A screen: back or close on one side, what you are on, its name, and actions. */
export function Page({ back, close, eyebrow, title, big, right, children }: { back?: string; close?: string; eyebrow?: ReactNode; title: ReactNode; big?: boolean; right?: ReactNode; children: ReactNode }) {
  const round = (href: string, label: string, d: string) => (
    <Link href={href} aria-label={label} className="rs-back">
      <Ico d={d} color="var(--tx)" />
    </Link>
  );
  return (
    <div className="rs">
      <div className="jr-top">
        {back && round(back, "Back", BACK)}
        <div className="t">
          {eyebrow && <small>{eyebrow}</small>}
          <h1 className={big || close ? "lg" : ""}>{title}</h1>
        </div>
        {right}
        {close && round(close, "Close", X)}
      </div>
      {children}
    </div>
  );
}
export const IconGo = ({ href, label, d }: { href: string; label: string; d: string }) => (
  <Link href={href} aria-label={label} className="rs-back">
    <Ico d={d} color="var(--tx)" />
  </Link>
);

/** Loading, offline and not-found, in words that fit anything shared. */
export function Wait({ error, retry, back = "/journal" }: { error: ApiError | null; retry: () => void; back?: string }) {
  if (!error) return <Loading />;
  const gone = error.status === 404 || error.status === 403;
  return (
    <>
      <Box>
        <div className="rs-lead">{error.status === 0 ? "You are offline" : gone ? "Not shared with you" : "Could not load"}</div>
        <div className="rs-mut">{error.status === 0 ? "Connect to the internet, then try again." : error.status === 404 ? "This was removed, or it is no longer shared with you." : error.message}</div>
      </Box>
      {!gone && <Btn onClick={retry}>Try again</Btn>}
      <Go href={back} kind="line">Go back</Go>
    </>
  );
}

type Opt<T extends string> = readonly [T, ReactNode];
export function Seg<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T | null; options: readonly Opt<T>[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div className="jr-seg" role="group" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v} type="button" aria-pressed={v === value} disabled={disabled} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}
export function SegLinks({ label, value, options }: { label: string; value: string; options: readonly (readonly [string, string, string])[] }) {
  return (
    <nav className="jr-seg" aria-label={label}>
      {options.map(([v, l, href]) => (
        <Link key={v} href={href} aria-current={v === value ? "page" : undefined}>
          {l}
        </Link>
      ))}
    </nav>
  );
}
export function Chips<T extends string>({ label, value, options, onChange, wrap, children }: { label: string; value: T | null; options: readonly Opt<T>[]; onChange: (v: T) => void; wrap?: boolean; children?: ReactNode }) {
  return (
    <div className={`jr-chips ${wrap ? "wrap" : ""}`} role="group" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v} type="button" className="jr-chip" aria-pressed={v === value} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
      {children}
    </div>
  );
}
/** A label over a control that is not an input. */
export const Named = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="rs-f jr-named">
    <span>{label}</span>
    {children}
  </div>
);

const TONES = ["", "b", "c", "d"];
/** The same person always gets the same colour. */
export const toneOf = (id: string) => TONES[[...id].reduce((n, c) => n + c.charCodeAt(0), 0) % TONES.length]!;
export const Av = ({ id, name }: { id: string; name: string }) => (
  <span className={`jr-av ${toneOf(id)}`} aria-hidden>
    {name.split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase()}
  </span>
);
export const Faces = ({ people, max = 5 }: { people: { personId: string; name: string }[]; max?: number }) => (
  <>
    {people.slice(0, max).map((p) => (
      <Av key={p.personId} id={p.personId} name={p.name} />
    ))}
    {people.length > max && <span className="rs-sm">+{people.length - max}</span>}
  </>
);

export function Tick({ on, label, onChange, disabled }: { on: boolean; label: string; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button type="button" className="jr-tick" aria-pressed={on} aria-label={`${on ? "Mark not done" : "Mark done"}: ${label}`} disabled={disabled} onClick={() => onChange(!on)}>
      <i>{on && <Ico d="M5 12l5 5 9-10" size={14} color="var(--bg)" />}</i>
    </button>
  );
}

/** Two steps before anything that cannot be undone. */
export function Confirm({ label, title, text, yes, onYes }: { label: string; title: string; text: string; yes: string; onYes: () => Promise<string | void> }) {
  const [open, setOpen] = useState(false);
  const m = useMsg();
  if (!open) return <TextBtn style={{ color: "var(--er)" }} onClick={() => setOpen(true)}>{label}</TextBtn>;
  return (
    <Box>
      <b>{title}</b>
      <div className="rs-mut">{text}</div>
      {m.view}
      <Btn kind="danger" disabled={m.busy} onClick={() => void m.run(onYes)}>{yes}</Btn>
      <TextBtn onClick={() => setOpen(false)}>Keep it</TextBtn>
    </Box>
  );
}

// ---- Uploads ----

export async function uploadJournalFile(original: File, onProgress: (p: number) => void = () => {}, photo = false): Promise<JournalFileDto> {
  const file = photo ? await smaller(original) : original;
  if (file.size > FILE_MAX_BYTES) throw new ApiError(400, "TOO_LARGE", `This file is ${(file.size / 1048576).toFixed(0)} MB. Files can be up to ${Math.round(FILE_MAX_BYTES / 1048576)} MB.`);
  const t = await api<LibraryUploadTicketDto>("/journal-files", { method: "POST", body: { name: file.name, mime: file.type || "application/octet-stream", size: file.size } });
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", t.uploadUrl);
    for (const [k, v] of Object.entries(t.headers)) xhr.setRequestHeader(k, v);
    xhr.withCredentials = t.uploadUrl.startsWith("/");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new ApiError(xhr.status, "UPLOAD_FAILED", "The upload failed. Please try again.")));
    xhr.onerror = () => reject(new ApiError(0, "NETWORK", "The upload stopped. Your details are still here. Check your connection and try again."));
    xhr.send(file);
  });
  return api<JournalFileDto>(`/journal-files/${t.fileId}/complete`, { method: "POST" });
}
export const sizeOf = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Phone photos are several megabytes: make a copy that is quick to open. */
async function smaller(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 400_000) return file;
  try {
    const img = await createImageBitmap(file);
    const k = Math.min(1, 1600 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    [c.width, c.height] = [Math.round(img.width * k), Math.round(img.height * k)];
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    const b = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.85));
    return b && b.size < file.size ? new File([b], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

export function FilePick({ file, set, accept, photo, children }: { file: { name: string } | null; set: (f: JournalFileDto | null) => void; accept?: string; photo?: boolean; children: ReactNode }) {
  const input = useRef<HTMLInputElement>(null);
  const [p, setP] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const pick = async (f: File | undefined) => {
    if (!f) return;
    setErr("");
    setP(0);
    try {
      set(await uploadJournalFile(f, setP, photo));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "The upload failed. Please try again.");
    } finally {
      setP(null);
      if (input.current) input.current.value = "";
    }
  };
  return (
    <>
      <input ref={input} type="file" hidden accept={photo ? "image/png,image/jpeg,image/webp,image/gif" : accept} onChange={(e) => void pick(e.target.files?.[0])} />
      <Btn kind="line" disabled={p !== null} onClick={() => input.current?.click()}>
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p !== null ? `Uploading… ${Math.round(p * 100)}%` : file ? file.name : children}</span>
      </Btn>
      {file && <TextBtn onClick={() => set(null)}>{photo ? "Remove photo" : "Remove file"}</TextBtn>}
      {err && <div role="alert" className="rs-msg bad">{err}</div>}
    </>
  );
}

// ---- Comments ----

const ago = (iso: string) => {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
};

/** Names after @ are picked from the members, so a mention always reaches someone who can open this. */
function Write({ people, label, button, onSend, children }: { people: MemberDto[]; label: string; button: string; onSend: (body: string, mentions: string[]) => Promise<void>; children?: ReactNode }) {
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<{ id: string; name: string }[]>([]);
  const box = useRef<HTMLTextAreaElement>(null);
  const m = useMsg();
  const at = /(?:^|\s)@([\p{L}\p{N} ]{0,24})$/u.exec(text);
  const found = at ? people.filter((p) => p.name.toLowerCase().startsWith(at[1]!.toLowerCase())).slice(0, 5) : [];
  const choose = (p: MemberDto) => {
    setText(text.slice(0, text.length - at![1]!.length) + p.name + " ");
    setPicked([...picked.filter((x) => x.id !== p.personId), { id: p.personId, name: p.name }]);
    box.current?.focus();
  };
  return (
    <>
      <label className="rs-f">
        {label}
        <textarea ref={box} rows={2} maxLength={2000} placeholder="Type @ to mention a member" value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      {found.length > 0 && !picked.some((p) => at && p.name.toLowerCase() === at[1]!.trim().toLowerCase()) && (
        <div className="jr-at" role="listbox" aria-label="Members">
          {found.map((p) => (
            <button key={p.personId} type="button" role="option" aria-selected={false} onClick={() => choose(p)}>
              {p.name}
            </button>
          ))}
        </div>
      )}
      {children}
      {m.view}
      <Btn disabled={m.busy || !text.trim()} onClick={() => void m.run(async () => { await onSend(text.trim(), picked.filter((p) => text.includes(`@${p.name}`)).map((p) => p.id)); setText(""); setPicked([]); })}>
        {button}
      </Btn>
    </>
  );
}

/** Threads on an entry, item, task or card: reply, resolve, delete your own, report someone else's. */
export function Comments({ target, id, within = {}, people, can, owner, quotes, title = "Comments" }: { target: ShareTarget; id: string; within?: { taskId?: string; cardId?: string }; people: MemberDto[]; can: boolean; owner: boolean; quotes?: boolean; title?: string }) {
  const url = `/together/${target}/${id}/comments`;
  const q = new URLSearchParams(within as Record<string, string>).toString();
  const list = useApi<CommentDto[]>(`${url}${q ? `?${q}` : ""}`);
  const [tab, setTab] = useState<"open" | "resolved">("open");
  const [reply, setReply] = useState<string | null>(null);
  const [quote, setQuote] = useState("");
  const m = useMsg();
  const all = list.data ?? [];
  const threads = all.filter((c) => !c.parentId && (tab === "resolved") === c.resolved);
  const send = async (body: string, mentions: string[], parentId?: string) => {
    list.setData(await api<CommentDto[]>(url, { method: "POST", body: { body, mentions, parentId, ...within, ...(quote && !parentId ? { quote } : {}) } }));
    setReply(null);
    setQuote("");
    setTab("open");
  };
  const del = (c: CommentDto) => m.run(async () => list.setData(await api<CommentDto[]>(`/together/comments/${c.id}`, { method: "DELETE" })));
  const one = (c: CommentDto) => (
    <div key={c.id} className={`jr-c ${c.parentId ? "reply" : ""}`}>
      <Av id={c.authorId} name={c.authorName} />
      <div className="mid">
        <span>{c.mine ? "You" : c.authorName} · {ago(c.createdAt)}</span>
        <p>{c.body}</p>
        <div className="jr-act">
          {can && !c.parentId && !c.resolved && <button type="button" onClick={() => setReply(reply === c.id ? null : c.id)}>Reply</button>}
          {can && !c.parentId && <button type="button" onClick={() => void m.run(async () => list.setData(await api<CommentDto[]>(`/together/comments/${c.id}/resolved`, { method: "PUT", body: { resolved: !c.resolved } })))}>{c.resolved ? "Open again" : "Resolve"}</button>}
          {(c.mine || owner) && <button type="button" aria-label={`Delete comment by ${c.authorName}`} onClick={() => void del(c)}>Delete</button>}
          {!c.mine && <Link href={`/journal/report?${new URLSearchParams({ type: "comment", id: c.id, about: c.authorId, name: c.authorName, back: window.location.pathname })}`} className="rs-sm" style={{ minHeight: 44, display: "flex", alignItems: "center" }}>Report</Link>}
        </div>
      </div>
    </div>
  );
  return (
    <>
      <h2>{title}</h2>
      {all.some((c) => c.resolved) && <Chips label="Comments shown" value={tab} options={[["open", "Open"], ["resolved", "Resolved"]]} onChange={setTab} />}
      {!list.data ? (
        list.error ? <Wait error={list.error} retry={list.reload} /> : <div className="rs-sk" />
      ) : threads.length === 0 ? (
        <div className="jr-empty">{tab === "resolved" ? "Resolved threads show here." : can ? "No comments yet. Start the conversation." : "No comments yet."}</div>
      ) : (
        threads.map((t) => (
          <Box key={t.id}>
            {t.quote && <div className="jr-quote">On: “{t.quote}”</div>}
            {one(t)}
            {all.filter((c) => c.parentId === t.id).map(one)}
            {reply === t.id && <Write people={people} label="Reply" button="Post reply" onSend={(b, ms) => send(b, ms, t.id)} />}
          </Box>
        ))
      )}
      {m.view}
      {can && reply === null && (
        <Write people={people} label="Add a comment" button="Post comment" onSend={(b, ms) => send(b, ms)}>
          {quotes && (
            <label className="rs-f">
              About these words (optional)
              <input maxLength={300} value={quote} onChange={(e) => setQuote(e.target.value)} placeholder="Copy the words it is about" />
            </label>
          )}
        </Write>
      )}
    </>
  );
}
export { ago };
