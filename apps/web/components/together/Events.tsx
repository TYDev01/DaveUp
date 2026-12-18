"use client";
// Official events: joining, shared materials and sessions for attendees; the
// library, team, joining rules, sessions and attendance for those who run it.
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  EVENT_KINDS,
  EVENT_KIND_LABEL,
  type EventAttendeeDto,
  type EventDto,
  type EventKind,
  type EventMaterialDto,
  type EventSessionDto,
  type EventsHomeDto,
  type JournalFileDto,
  type PickDto,
} from "@daveup/shared";
import { api, useApi } from "@/lib/api";
import { useSession } from "@/lib/session";
import { CheckInView, HostCodeView } from "../resources/checkin";
import { Area, Box, Btn, Check, Go, Input, Row, Select, Tag, TextBtn, TextLink, copyText, dayOf, longWhen, plural, shortDay, useMsg, when, type IconName } from "../resources/kit";
import { LibraryPick } from "./Materials";
import { Av, Chips, Confirm, FilePick, Named, Page, Seg, SegLinks, Wait, sizeOf } from "./kit";

export const E = "/journal/events";
const useEvent = (id: string) => useApi<EventDto>(`/events/${id}`);
const runs = (e: EventDto) => e.role !== "attendee";
const dates = (e: { startsOn: string; endsOn: string }) => (e.startsOn === e.endsOn ? dayOf(e.startsOn) : `${shortDay(e.startsOn)} to ${dayOf(e.endsOn)}`);
const PLACE = { online: "Online in DaveUp", in_person: "In person", both: "Online and in person" } as const;
const placeOf = (s: EventSessionDto) => (s.place === "online" ? PLACE.online : s.place === "both" ? `${s.venue} and online` : s.venue);
const two = (n: number) => String(n).padStart(2, "0");
const parts = (iso: string) => { const d = new Date(iso); return { on: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, at: `${two(d.getHours())}:${two(d.getMinutes())}` }; };

function Tabs({ e, on }: { e: EventDto; on: string }) {
  const t: [string, string, string][] = e.role === "organizer"
    ? [["library", "Library", `${E}/${e.id}/library`], ["team", "Team", `${E}/${e.id}/team`], ["join", "Join", `${E}/${e.id}/join`], ["sessions", "Sessions", `${E}/${e.id}/sessions`]]
    : e.role === "facilitator"
      ? [["library", "Library", `${E}/${e.id}/library`], ["sessions", "Sessions", `${E}/${e.id}/sessions`]]
      : [["shared", "Shared", `${E}/${e.id}`], ["uploads", "My uploads", `${E}/${e.id}/uploads`], ["sessions", "Sessions", `${E}/${e.id}/sessions`]];
  return <SegLinks label="Event sections" value={on} options={t} />;
}
const roleName = { organizer: "Organizer", facilitator: "Facilitator", attendee: "Attendee" } as const;

/** Load the event; people who are not in yet see only what it is. */
function With({ id, back = E, title, children }: { id: string; back?: string; title: string; children: (e: EventDto, set: (e: EventDto) => void, reload: () => void) => React.ReactNode }) {
  const res = useEvent(id);
  if (!res.data) return <Page back={back} title={title}><Wait error={res.error} retry={res.reload} back={E} /></Page>;
  if (res.data.status !== "joined") return <Pending e={res.data} reload={res.reload} />;
  return <>{children(res.data, res.setData, res.reload)}</>;
}
function Pending({ e, reload }: { e: EventDto; reload: () => void }) {
  const router = useRouter();
  const m = useMsg();
  const answer = (accept: boolean) => m.run(async () => { await api(`/events/${e.id}/answer`, { method: "POST", body: { accept } }); if (accept) reload(); else router.replace(E); });
  return (
    <Page back={E} eyebrow={e.churchName} title={e.name} big>
      <Box><b>{EVENT_KIND_LABEL[e.kind]}</b><div className="rs-mut">{[dates(e), e.venue].filter(Boolean).join(" · ")}</div></Box>
      {e.status === "invited" ? (
        <>
          <Box><b>You are invited to facilitate</b><div className="rs-mut">You would run the sessions given to you, share materials in them, and take their attendance.</div></Box>
          <div className="rs-g2"><Btn disabled={m.busy} onClick={() => void answer(true)}>Accept</Btn><Btn kind="line" disabled={m.busy} onClick={() => void answer(false)}>Decline</Btn></div>
        </>
      ) : (
        <Box><b>Waiting for the organizer</b><div className="rs-mut">{e.organizers.join(", ")} approves who joins. You will be told when they answer.</div></Box>
      )}
      {m.view}
    </Page>
  );
}

// ---- Home, new, join ----

export function EventsHome() {
  const res = useApi<EventsHomeDto>("/events");
  const d = res.data;
  if (!d) return <Page back="/journal" title="Events" big><Wait error={res.error} retry={res.reload} /></Page>;
  const [mine, going] = [d.events.filter((e) => e.role !== "attendee"), d.events.filter((e) => e.role === "attendee")];
  const tag = (s: string) => (s === "requested" ? "Waiting" : s === "invited" ? "Invited" : undefined);
  return (
    <Page back="/journal" eyebrow="Official conferences and trainings" title="Events" big>
      <Go href={`${E}/join`}>Join with a code or link</Go>
      <h2>Attending</h2>
      {going.map((e) => <Row key={e.id} icon="calendar" title={e.name} sub={`${e.churchName} · ${dates(e)}`} tag={tag(e.status)} tone="wn" href={`${E}/${e.id}`} />)}
      {!going.length && <div className="rs-mut">You have not joined an event yet.</div>}
      {(mine.length > 0 || d.canCreate || d.needsPlan) && <h2>Organising</h2>}
      {mine.map((e) => <Row key={e.id} icon="people" title={e.name} sub={e.status === "invited" ? "You are invited to facilitate" : `${roleName[e.role]} · ${dates(e)}`} tag={tag(e.status)} tone="wn" href={e.status === "invited" ? `${E}/${e.id}` : `${E}/${e.id}/library`} />)}
      {d.canCreate && <Go href={`${E}/new`} kind="line">+ Create official event</Go>}
      {d.needsPlan && <Box><b>Official events need a paid plan</b><div className="rs-mut">{d.orgName} can add it under Plan and billing.</div><TextLink href="/admin/billing">See plans</TextLink></Box>}
      <Box><b>Your notes stay yours</b><div className="rs-mut">Conference notes you create are personal. They are not an official event.</div></Box>
      <TextLink href="/journal/new?kind=meeting&format=conference">Write my own conference notes</TextLink>
    </Page>
  );
}

export function EventNew() {
  const router = useRouter();
  const home = useApi<EventsHomeDto>("/events");
  const [f, setF] = useState({ name: "", kind: "conference" as EventKind, venue: "", startsOn: "", endsOn: "" });
  const m = useMsg();
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  if (!home.data) return <Page close={E} title="New event"><Wait error={home.error} retry={home.reload} back={E} /></Page>;
  if (!home.data.canCreate) return <Page close={E} title="New event"><div className="jr-empty">{home.data.needsPlan ? "Official events need a paid plan: Pro, Campus or Network." : "Administrators of an organization create official events."}</div></Page>;
  return (
    <Page close={E} eyebrow="Organizer only" title="New event">
      <div className="rs-mut">Belongs to {home.data.orgName}</div>
      <Input label="Event name" placeholder="Add name" maxLength={120} value={f.name} onChange={(e) => set({ name: e.target.value })} />
      <Select label="Event type" value={f.kind} onChange={(e) => set({ kind: e.target.value as EventKind })} options={EVENT_KINDS.map((k): [string, string] => [k, EVENT_KIND_LABEL[k]])} />
      <Input label="Venue" placeholder="Add venue" maxLength={160} value={f.venue} onChange={(e) => set({ venue: e.target.value })} />
      <Box><b>Online meetings and attendance</b><div className="rs-mut">Held in DaveUp. Set up each session after you create the event.</div></Box>
      <div className="rs-g2">
        <Input label="Start date" type="date" value={f.startsOn} onChange={(e) => set({ startsOn: e.target.value, ...(!f.endsOn || f.endsOn < e.target.value ? { endsOn: e.target.value } : {}) })} />
        <Input label="End date" type="date" min={f.startsOn || undefined} value={f.endsOn} onChange={(e) => set({ endsOn: e.target.value })} />
      </div>
      <div className="rs-mut">You become the organizer. Nothing is visible to attendees until you publish and invite.</div>
      {m.view}
      <Btn disabled={m.busy || !f.name.trim() || !f.startsOn || !f.endsOn} onClick={() => void m.run(async () => { const e = await api<EventDto>("/events", { method: "POST", body: { ...f, name: f.name.trim() } }); router.replace(`${E}/${e.id}/sessions`); })}>Create event</Btn>
    </Page>
  );
}

export function EventJoin() {
  const q = useSearchParams();
  const router = useRouter();
  const [code, setCode] = useState(q.get("code") ?? "");
  const m = useMsg();
  // A pasted invitation link holds the code.
  const typed = /[?&]code=([\w-]+)/.exec(code)?.[1] ?? code.trim();
  return (
    <Page close={E} eyebrow="Code or invitation link" title="Join an event">
      <Input label="Event code or invitation link" placeholder="Type the code or paste the link" autoCapitalize="characters" value={code} onChange={(e) => (setCode(e.target.value), m.say(""))} />
      <Box><b>Before you join</b><div className="rs-mut">Organizers see your name and joining status. They cannot read your personal notes. Joining an event does not join the organization.</div></Box>
      {m.view}
      <Btn disabled={m.busy || typed.length < 4} onClick={() => void m.run(async () => { const r = await api<{ id: string }>("/events/join", { method: "POST", body: { code: typed } }); router.replace(`${E}/${r.id}`); })}>Join event</Btn>
    </Page>
  );
}

// ---- Attendee: materials and uploads ----

const ICON: Record<EventMaterialDto["kind"], IconName> = { file: "reading", audio: "audio", video: "video", link: "link" };
const typeOf = (x: EventMaterialDto) => (x.mime === "application/pdf" ? "PDF" : { file: "File", audio: "Audio", video: "Video", link: "Link" }[x.kind]);

export function EventMaterials({ id }: { id: string }) {
  const router = useRouter();
  return (
    <With id={id} title="Shared materials">
      {(e) => {
        const rows = e.materials.filter((x) => x.status === "published");
        return (
          <Page back={E} eyebrow={`${e.name} · ${roleName[e.role]}`} title="Shared materials">
            {runs(e) ? <TextLink href={`${E}/${id}/library`}>Back to the organizer view</TextLink> : <Tabs e={e} on="shared" />}
            {rows.map((x) => (
              <Row key={x.id} icon={ICON[x.kind]} title={x.title} sub={x.open ? [typeOf(x), x.sessionTitle ?? x.presenter, x.download ? "View and download" : "View only"].filter(Boolean).join(" · ") : `Opens ${when(x.opensAt!)}`} tag={x.open && x.version > 1 ? "New version" : undefined} locked={!x.open} href={x.open ? `/journal/materials/event/${x.id}?back=${E}/${id}` : undefined} />
            ))}
            {!rows.length && <div className="jr-empty">Nothing is shared yet. Materials show here when the organizers release them.</div>}
            <div className="rs-mut">Your notes belong to you. Organizers and facilitators cannot read them.</div>
            {!runs(e) && <Confirm label="Leave this event" title="Leave this event?" text="You lose its materials now. Your own notes in the Journal stay. Your attendance record stays with the organizers." yes="Leave" onYes={async () => { await api(`/events/${id}/leave`, { method: "POST" }); router.replace(E); }} />}
          </Page>
        );
      }}
    </With>
  );
}

export function MyUploads({ id }: { id: string }) {
  return (
    <With id={id} title="My uploads">
      {(e, set) => <UploadsBody e={e} set={set} />}
    </With>
  );
}
function UploadsBody({ e, set }: { e: EventDto; set: (e: EventDto) => void }) {
  const { me } = useSession();
  const [file, setFile] = useState<JournalFileDto | null>(null);
  const [title, setTitle] = useState("");
  const [ok, setOk] = useState(false);
  const m = useMsg();
  const mine = e.materials.filter((x) => x.status === "offered" || (x.addedBy === me?.person.fullName && x.status === "published"));
  return (
    <Page back={E} eyebrow={`${e.name} · Attendee`} title="My uploads">
      <Tabs e={e} on="uploads" />
      <Box><b>Keep it to yourself</b><div className="rs-mut">Photos, recordings and files for your own notes go in your Journal. Organizers never see them.</div><Go href="/journal/new?kind=meeting&format=conference" kind="line">Write my notes</Go></Box>
      {e.uploads ? (
        <>
          <h2>Offer a file to everyone</h2>
          <div className="rs-mut">An organizer approves it before others can see it.</div>
          <FilePick file={file} set={(f) => (setFile(f), f && !title && setTitle(f.name.replace(/\.\w+$/, "").slice(0, 120)))}>Choose file</FilePick>
          <Input label="Title" maxLength={120} value={title} onChange={(x) => setTitle(x.target.value)} />
          <Check on={ok} set={setOk}>I have permission to share this material</Check>
          {m.view}
          <Btn disabled={m.busy || !file || !title.trim() || !ok} onClick={() => void m.run(async () => { set(await api<EventDto>(`/events/${e.id}/materials`, { method: "POST", body: { title: title.trim(), fileId: file!.id, release: "now" } })); setFile(null); setTitle(""); setOk(false); return "Sent for approval"; })}>Send for approval</Btn>
        </>
      ) : (
        <div className="rs-mut">The organizers are not taking shared uploads for this event.</div>
      )}
      {mine.map((x) => (
        <Box key={x.id}>
          <div className="jr-line"><div className="mid"><b>{x.title}</b><span className="s">{typeOf(x)}{x.size ? ` · ${sizeOf(x.size)}` : ""}</span></div><Tag tone={x.status === "offered" ? "wn" : "ok"}>{x.status === "offered" ? "Waiting" : "Shared"}</Tag></div>
          {x.status === "offered" && <TextBtn disabled={m.busy} onClick={() => void m.run(async () => set(await api<EventDto>(`/events/materials/${x.id}`, { method: "DELETE" })))}>Take it back</TextBtn>}
        </Box>
      ))}
    </Page>
  );
}

// ---- Organizer: library ----

const stateOf = (x: EventMaterialDto) => (x.status === "offered" ? "Waiting for approval" : x.status === "draft" ? "Draft" : x.open ? "Published" : `Opens ${when(x.opensAt!)}`);
export function EventLibrary({ id }: { id: string }) {
  const router = useRouter();
  const [show, setShow] = useState<"all" | "published" | "scheduled" | "draft">("all");
  return (
    <With id={id} title="Event library">
      {(e) => {
        const rows = e.materials.filter((x) => show === "all" || (show === "published" ? x.status === "published" && x.open : show === "scheduled" ? x.status === "published" && !x.open : x.status !== "published"));
        return (
          <Page back={E} eyebrow={`${e.name} · ${roleName[e.role]}`} title="Event library">
            <Tabs e={e} on="library" />
            <Chips label="Show" value={show} options={[["all", "All"], ["published", "Published"], ["scheduled", "Scheduled"], ["draft", "Draft"]]} onChange={setShow} />
            {rows.map((x) => <Row key={x.id} icon={ICON[x.kind]} title={x.title} sub={[typeOf(x), x.sessionTitle ?? "Whole event", stateOf(x), x.version > 1 && `v${x.version}`, x.status === "offered" && `From ${x.addedBy}`].filter(Boolean).join(" · ")} tag={x.status === "offered" ? "Review" : undefined} tone="wn" href={x.canEdit ? `${E}/${id}/material/${x.id}` : `/journal/materials/event/${x.id}?back=${E}/${id}/library`} />)}
            {!rows.length && <div className="jr-empty">{show === "all" ? "Nothing here yet. Publish slides, a manual or a replay for your attendees." : "Nothing here."}</div>}
            <Go href={`${E}/${id}/publish`}>+ Publish material</Go>
            <Row icon="folder" title="Use an existing file" sub="From the Resources library" href={`${E}/${id}/publish?source=library`} />
            <TextLink href={`${E}/${id}`}>See what attendees see</TextLink>
            {e.role === "organizer" && <Confirm label="Delete event" title={`Delete ${e.name}?`} text="Its sessions, materials and attendance are deleted for everyone. Attendees keep their own Journal notes." yes="Delete for good" onYes={async () => { await api(`/events/${id}`, { method: "DELETE" }); router.replace(E); }} />}
          </Page>
        );
      }}
    </With>
  );
}

type Source = "file" | "link" | "library";
function SourcePick({ source, setSource, file, setFile, url, setUrl, lib, setLib, named }: { source: Source; setSource: (s: Source) => void; file: JournalFileDto | null; setFile: (f: JournalFileDto | null) => void; url: string; setUrl: (s: string) => void; lib: { id: string } | null; setLib: (f: { id: string }) => void; named?: (n: string) => void }) {
  return (
    <>
      <Seg label="Source" value={source} options={[["file", "File"], ["link", "Link"], ["library", "Library"]]} onChange={setSource} />
      {source === "file" && <FilePick file={file} set={(f) => (setFile(f), f && named?.(f.name.replace(/\.\w+$/, "")))}>Choose file</FilePick>}
      {source === "link" && <Input label="Web address" type="url" placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} />}
      {source === "library" && <LibraryPick value={lib?.id ?? null} onPick={(f) => (setLib(f), named?.(f.title))} />}
    </>
  );
}
function useSource(first: Source) {
  const [source, setSource] = useState<Source>(first);
  const [file, setFile] = useState<JournalFileDto | null>(null);
  const [url, setUrl] = useState("");
  const [lib, setLib] = useState<{ id: string } | null>(null);
  const body = source === "file" ? file && { fileId: file.id } : source === "link" ? /^https?:\/\/\S+\.\S+/.test(url.trim()) && { url: url.trim() } : lib && { libraryId: lib.id };
  return { body: body || null, props: { source, setSource, file, setFile, url, setUrl, lib, setLib } };
}

/** Publish something new, or change how a material is released. */
export function Publish({ id, materialId }: { id: string; materialId?: string }) {
  return (
    <With id={id} back={`${E}/${id}/library`} title="Publish material">
      {(e) => {
        const x = e.materials.find((m) => m.id === materialId);
        if (materialId && !x) return <Page close={`${E}/${id}/library`} title="Material"><div className="jr-empty">This material was removed.</div></Page>;
        return <PublishForm e={e} x={x} />;
      }}
    </With>
  );
}
function PublishForm({ e, x }: { e: EventDto; x?: EventMaterialDto }) {
  const q = useSearchParams();
  const router = useRouter();
  const src = useSource(q.get("source") === "library" ? "library" : "file");
  const mySessions = e.role === "organizer" ? e.sessions : e.sessions.filter((s) => s.canHost);
  const session0 = e.sessions.find((s) => s.id === x?.sessionId);
  const after0 = !!x?.opensAt && !!session0 && new Date(x.opensAt).getTime() === new Date(session0.startsAt).getTime() + session0.minutes * 60_000;
  const at0 = x?.opensAt ? parts(x.opensAt) : { on: "", at: "09:00" };
  const [f, setF] = useState({ title: x?.title ?? "", presenter: x?.presenter ?? "", sessionId: x?.sessionId ?? (e.role === "organizer" ? "" : (mySessions[0]?.id ?? "")), release: (x?.status === "draft" ? "draft" : after0 ? "after" : x && !x.open && x.opensAt ? "at" : "now") as "draft" | "now" | "at" | "after", ...at0, download: x?.download ?? false });
  const [ok, setOk] = useState(!!x);
  const m = useMsg();
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const back = `${E}/${e.id}/library`;
  const offered = x?.status === "offered";
  const save = () => m.run(async () => {
    const body = { title: f.title.trim(), presenter: f.presenter.trim(), sessionId: f.sessionId || null, release: f.release, opensAt: f.release === "at" ? new Date(`${f.on}T${f.at || "09:00"}`).toISOString() : null, download: f.download };
    if (x) await api(`/events/materials/${x.id}`, { method: "PATCH", body });
    else await api(`/events/${e.id}/materials`, { method: "POST", body: { ...body, ...src.body } });
    router.replace(back);
  });
  if (e.role !== "organizer" && !mySessions.length) return <Page close={back} title="Publish material"><div className="jr-empty">No session is assigned to you yet. Ask the organizer.</div></Page>;
  return (
    <Page close={back} eyebrow={offered ? `Offered by ${x!.addedBy}` : "Shared with attendees"} title={offered ? "Review upload" : x ? "Material" : "Publish material"}>
      {x ? <Row icon={ICON[x.kind]} title={x.title} sub={[typeOf(x), x.size && sizeOf(x.size), stateOf(x)].filter(Boolean).join(" · ")} href={`/journal/materials/event/${x.id}?back=${E}/${e.id}/material/${x.id}`} /> : <SourcePick {...src.props} named={(n) => !f.title && set({ title: n.slice(0, 120) })} />}
      {x && !offered && <Row icon="rules" title="Versions" sub={`Version ${x.version} is current`} href={`${E}/${e.id}/material/${x.id}/versions`} />}
      <Input label="Material title" maxLength={120} value={f.title} onChange={(v) => set({ title: v.target.value })} />
      <Input label="Presenter" placeholder="Add a name" maxLength={120} value={f.presenter} onChange={(v) => set({ presenter: v.target.value })} />
      <Select label="Session" value={f.sessionId} onChange={(v) => set({ sessionId: v.target.value, ...(!v.target.value && f.release === "after" ? { release: "now" as const } : {}) })} options={[...(e.role === "organizer" ? [["", "Whole event"] as [string, string]] : []), ...mySessions.map((s): [string, string] => [s.id, s.title])]} />
      <Named label="Release"><Seg label="Release" value={f.release} options={[["now", offered ? "Approve now" : "Now"], ["at", "At a time"], ...(f.sessionId ? [["after", "After session"] as const] : []), ...(offered ? [] : [["draft", "Draft"] as const])]} onChange={(release) => set({ release })} /></Named>
      {f.release === "at" && <div className="rs-g2"><Input label="Release date" type="date" value={f.on} onChange={(v) => set({ on: v.target.value })} /><Input label="Release time" type="time" value={f.at} onChange={(v) => set({ at: v.target.value })} /></div>}
      <Named label="Access"><Seg label="Access" value={f.download ? "both" : "view"} options={[["view", "View only"], ["both", "View and download"]]} onChange={(v) => set({ download: v === "both" })} /></Named>
      <div className="rs-sm">View only limits downloads. It cannot stop screenshots.</div>
      {!x && <Check on={ok} set={setOk}>I have permission to share this material</Check>}
      {m.view}
      <Btn disabled={m.busy || !f.title.trim() || !ok || (!x && !src.body) || (f.release === "at" && !f.on)} onClick={() => void save()}>{f.release === "draft" ? "Save draft" : f.release === "now" ? (offered ? "Approve and publish" : x ? "Save" : "Publish material") : "Schedule material"}</Btn>
      {x && <Confirm label={offered ? "Decline this upload" : "Remove material"} title={offered ? "Decline this upload?" : "Remove this material?"} text="Attendees can no longer open it. Notes they wrote about it here are removed too." yes={offered ? "Decline" : "Remove"} onYes={async () => { await api(`/events/materials/${x.id}`, { method: "DELETE" }); router.replace(back); }} />}
    </Page>
  );
}

export function MaterialVersions({ id, materialId }: { id: string; materialId: string }) {
  const res = useApi<{ version: number; note: string; createdAt: string }[]>(`/events/materials/${materialId}/versions`);
  const src = useSource("file");
  const [note, setNote] = useState("");
  const [tell, setTell] = useState(true);
  const m = useMsg();
  const back = `${E}/${id}/material/${materialId}`;
  if (!res.data) return <Page close={back} title="Material versions"><Wait error={res.error} retry={res.reload} back={E} /></Page>;
  return (
    <Page close={back} eyebrow="New version, safe notes" title="Material versions">
      {res.data.map((v, i) => <Box key={v.version}><div className="jr-line"><div className="mid"><b>Version {v.version}</b><span className="s">{dayOf(v.createdAt)}{v.note ? ` · ${v.note}` : ""}</span></div><Tag tone={i ? "t2" : "ok"}>{i ? "Replaced" : "Current"}</Tag></div></Box>)}
      <h2>Upload a new version</h2>
      <SourcePick {...src.props} />
      <Input label="What changed?" placeholder="Added two slides" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
      <Check on={tell} set={setTell}>Notify attendees</Check>
      <div className="rs-mut">Attendees keep their notes. A note written on an older version says so.</div>
      {m.view}
      <Btn disabled={m.busy || !src.body} onClick={() => void m.run(async () => { res.setData(await api(`/events/materials/${materialId}/versions`, { method: "POST", body: { ...src.body, note: note.trim(), tell } })); setNote(""); src.props.setFile(null); src.props.setUrl(""); return "New version published"; })}>Publish new version</Btn>
    </Page>
  );
}

// ---- Organizer: team and joining ----

export function EventTeam({ id }: { id: string }) {
  return <With id={id} title="Event team">{(e, set) => <TeamBody e={e} set={set} />}</With>;
}
function TeamBody({ e, set }: { e: EventDto; set: (e: EventDto) => void }) {
  const [add, setAdd] = useState(false);
  const [q, setQ] = useState("");
  const [find, setFind] = useState("");
  useEffect(() => { const t = setTimeout(() => setFind(q.trim()), 250); return () => clearTimeout(t); }, [q]);
  const pick = useApi<PickDto>(add ? `/together/people?q=${encodeURIComponent(find)}` : null);
  const { me } = useSession();
  const m = useMsg();
  if (!e.manage) return <Page back={E} title="Event team"><div className="jr-empty">Only organizers manage the team.</div></Page>;
  const team = e.manage.people.filter((p) => p.role !== "attendee");
  const invite = (personId: string, said: string) => m.run(async () => { set(await api<EventDto>(`/events/${e.id}/facilitators`, { method: "POST", body: { personId } })); return said; });
  return (
    <Page back={E} eyebrow={`${e.name} · Organizer`} title="Event team">
      <Tabs e={e} on="team" />
      <Box>
        {team.map((p) => {
          const s = e.sessions.filter((x) => x.facilitatorId === p.personId).map((x) => x.title);
          return (
            <div key={p.personId} className="jr-line">
              <Av id={p.personId} name={p.name} />
              <div className="mid"><b>{p.personId === me?.person.id ? "You" : p.name}</b><span className="s">{p.role === "organizer" ? "Organizer" : p.status === "invited" ? "Invite pending" : s.length ? s.join(", ") : "No session yet"}</span></div>
              {p.role === "facilitator" && (
                <>
                  {p.status === "invited" && <TextBtn disabled={m.busy} onClick={() => void invite(p.personId, "Invitation sent again")}>Resend</TextBtn>}
                  <TextBtn disabled={m.busy} aria-label={`Remove ${p.name}`} onClick={() => void m.run(async () => set(await api<EventDto>(`/events/${e.id}/people/${p.personId}`, { method: "PUT", body: { accept: false } })))}>Remove</TextBtn>
                </>
              )}
            </div>
          );
        })}
      </Box>
      {add ? (
        <>
          <Input label="Search members" placeholder="Name" autoFocus value={q} onChange={(x) => setQ(x.target.value)} />
          {pick.data && <Box>{pick.data.people.filter((p) => !team.some((t) => t.personId === p.personId)).map((p) => <div key={p.personId} className="jr-line"><Av id={p.personId} name={p.name} /><b className="mid">{p.name}</b><button type="button" className="jr-chip ac" disabled={m.busy} onClick={() => void invite(p.personId, `${p.name} is invited`)}>Invite</button></div>)}{!pick.data.people.length && <div className="rs-mut">Nobody by that name.</div>}</Box>}
        </>
      ) : <Btn kind="line" onClick={() => setAdd(true)}>+ Invite facilitator</Btn>}
      {m.view}
      <Named label="Attendee uploads to the shared library"><Seg label="Attendee uploads" value={e.uploads ? "on" : "off"} options={[["off", "Off"], ["on", "Needs approval"]]} onChange={(v) => void m.run(async () => set(await api<EventDto>(`/events/${e.id}`, { method: "PATCH", body: { uploads: v === "on" } })))} /></Named>
      <div className="rs-mut">Off by default. Personal uploads are always private.</div>
      <Box><b>Facilitators can</b><div className="rs-mut">Publish to the sessions they run, set download access, replace their own files, and take their attendance.</div></Box>
    </Page>
  );
}

export function EventInvite({ id }: { id: string }) {
  return <With id={id} title="Invite attendees">{(e, set) => (e.manage ? <InviteBody e={e} mg={e.manage} set={set} /> : <Page back={E} title="Invite attendees"><div className="jr-empty">Only organizers manage joining.</div></Page>)}</With>;
}
function InviteBody({ e, mg, set }: { e: EventDto; mg: NonNullable<EventDto["manage"]>; set: (e: EventDto) => void }) {
  const [cap, setCap] = useState(String(mg.capacity));
  const m = useMsg();
  const patch = (body: object, said: string) => m.run(async () => { set(await api<EventDto>(`/events/${e.id}`, { method: "PATCH", body })); return said; });
  const answer = (personId: string, accept: boolean) => m.run(async () => set(await api<EventDto>(`/events/${e.id}/people/${personId}`, { method: "PUT", body: { accept } })));
  const link = `${window.location.origin}${E}/join?code=${mg.code}`;
  const asked = mg.people.filter((p) => p.status === "requested");
  const joined = mg.people.filter((p) => p.role === "attendee" && p.status === "joined");
  return (
    <Page back={E} eyebrow={`${e.name} · Organizer`} title="Invite attendees">
      <Tabs e={e} on="join" />
      <Box>
        <div className="rs-sm">Event code</div>
        <div style={{ fontSize: 30, fontWeight: 800, letterSpacing: 3 }}>{mg.code.slice(0, 4)}-{mg.code.slice(4)}</div>
        <div className="rs-g2">
          <Btn onClick={() => void copyText(link).then((ok) => m.say(ok ? "Link copied" : link))}>Copy link</Btn>
          <Btn kind="line" disabled={m.busy} onClick={() => void patch({ resetCode: true }, "New code made. The old one and its link no longer work.")}>Reset code</Btn>
        </div>
      </Box>
      {m.view}
      {asked.length > 0 && <h2>Asking to join</h2>}
      {asked.map((p) => <Box key={p.personId}><b>{p.name}</b><div className="rs-g2"><Btn disabled={m.busy} onClick={() => void answer(p.personId, true)}>Approve</Btn><Btn kind="line" disabled={m.busy} onClick={() => void answer(p.personId, false)}>Decline</Btn></div></Box>)}
      <Named label="Joining"><Seg label="Joining" value={mg.approval ? "ask" : "open"} options={[["open", "Open with code"], ["ask", "Organizer approves"]]} onChange={(v) => void patch({ approval: v === "ask" }, "Saved")} /></Named>
      <div className="rs-g2">
        <Input label="Code works until" type="date" value={mg.codeUntil ?? ""} onChange={(v) => void patch({ codeUntil: v.target.value || null }, "Saved")} />
        <Input label="Attendee limit" inputMode="numeric" value={cap} onChange={(v) => setCap(v.target.value.replace(/\D/g, ""))} onBlur={() => Number(cap) > 0 && Number(cap) !== mg.capacity && void patch({ capacity: Number(cap) }, "Saved")} />
      </div>
      <div className="rs-mut">Attendees need a DaveUp account. Joining gives access to this event&apos;s released materials only, not to the organization.</div>
      <h2>{plural(joined.length, "attendee")}</h2>
      {joined.length > 0 && <Box>{joined.map((p) => <div key={p.personId} className="jr-line"><Av id={p.personId} name={p.name} /><b className="mid">{p.name}</b><TextBtn disabled={m.busy} aria-label={`Remove ${p.name}`} onClick={() => void answer(p.personId, false)}>Remove</TextBtn></div>)}</Box>}
    </Page>
  );
}

// ---- Sessions ----

const endOf = (s: EventSessionDto) => new Date(s.startsAt).getTime() + s.minutes * 60_000;
const roomOpen = (s: EventSessionDto) => !s.ended && Date.now() > new Date(s.startsAt).getTime() - 10 * 60_000 && Date.now() < endOf(s) + 60 * 60_000;
export function EventSessions({ id }: { id: string }) {
  return (
    <With id={id} title="Sessions">
      {(e) => {
        const team = runs(e);
        const online = e.sessions.filter((s) => s.place !== "in_person");
        const here = e.sessions.filter((s) => s.place === "in_person");
        const own = (s: EventSessionDto) => s.canHost;
        const row = (s: EventSessionDto, kind: "online" | "here") => (
          <div key={s.id} style={{ display: "contents" }}>
            <Row
              icon={kind === "online" ? "live" : "people"}
              title={s.title}
              sub={`${when(s.startsAt)} · ${s.minutes} min · ${placeOf(s)}`}
              tag={s.ended ? "Ended" : s.mine?.present ? "Present" : kind === "online" && roomOpen(s) ? "Open" : s.checkinOpen ? "Check in" : undefined}
              tone={s.ended ? "t2" : "ok"}
              href={own(s) ? `${E}/${id}/sessions/${s.id}` : kind === "online" ? `${E}/${id}/room/${s.id}` : s.checkinOpen ? `${E}/check-in/${s.id}` : `${E}/${id}/attendance`}
            />
            {!own(s) && s.place === "both" && s.checkinOpen && <TextLink href={`${E}/check-in/${s.id}`}>I am there in person: check in</TextLink>}
          </div>
        );
        return (
          <Page back={E} eyebrow={`${e.name} · ${roleName[e.role]}`} title={team ? "Sessions and attendance" : "Sessions"}>
            <Tabs e={e} on="sessions" />
            {online.length > 0 && <h2>Online in DaveUp</h2>}
            {online.map((s) => row(s, "online"))}
            {here.length > 0 && <h2>In person</h2>}
            {here.map((s) => row(s, "here"))}
            {!e.sessions.length && <div className="jr-empty">{team ? "No sessions yet." : "The organizers have not added sessions yet."}</div>}
            {e.role === "organizer" && <Go href={`${E}/${id}/sessions/new`}>+ Add session</Go>}
            {e.role === "organizer" && e.sessions.some((s) => s.attendance) && <Go href={`/api/events/${id}/attendance.csv`} kind="line">Export attendance</Go>}
            {!team && e.sessions.length > 0 && <Go href={`${E}/${id}/attendance`} kind="line">My attendance</Go>}
            <div className="rs-sm">Times show in your own time zone.</div>
          </Page>
        );
      }}
    </With>
  );
}

export function SessionSetup({ id, sessionId }: { id: string; sessionId?: string }) {
  return (
    <With id={id} back={`${E}/${id}/sessions`} title="Session">
      {(e) => {
        const s = e.sessions.find((x) => x.id === sessionId);
        if (e.role !== "organizer" || (sessionId && !s)) return <Page back={`${E}/${id}/sessions`} title="Session"><div className="jr-empty">{s ? "Only organizers change sessions." : "This session was removed."}</div></Page>;
        return <SetupForm e={e} s={s} />;
      }}
    </With>
  );
}
function SetupForm({ e, s }: { e: EventDto; s?: EventSessionDto }) {
  const router = useRouter();
  const at = s ? parts(s.startsAt) : { on: e.startsOn, at: "" };
  const [f, setF] = useState({ title: s?.title ?? "", ...at, minutes: String(s?.minutes ?? 45), host: s?.host ?? "", place: s?.place ?? ("online" as EventSessionDto["place"]), venue: s?.venue || e.venue, waitingRoom: s?.waitingRoom ?? true, video: s?.video ?? true, attendance: s?.attendance ?? true, minPercent: String(s?.minPercent ?? 50), selfCheckin: s?.selfCheckin ?? true, facilitatorId: s?.facilitatorId ?? "" });
  const m = useMsg();
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const online = f.place !== "in_person";
  const place = f.place !== "online";
  const back = `${E}/${e.id}/sessions${s ? `/${s.id}` : ""}`;
  const ready = f.title.trim() && f.on && f.at && f.host.trim() && Number(f.minutes) >= 5 && (!place || f.venue.trim());
  const team = (e.manage?.people ?? []).filter((p) => p.role !== "attendee" && p.status === "joined");
  const save = () => m.run(async () => {
    const body = { title: f.title.trim(), startsAt: new Date(`${f.on}T${f.at}`).toISOString(), minutes: Number(f.minutes), host: f.host.trim(), place: f.place, venue: place ? f.venue.trim() : "", waitingRoom: f.waitingRoom, video: f.video, attendance: f.attendance, minPercent: Number(f.minPercent), selfCheckin: f.selfCheckin, facilitatorId: f.facilitatorId || null };
    await api(s ? `/events/sessions/${s.id}` : `/events/${e.id}/sessions`, { method: s ? "PUT" : "POST", body });
    router.replace(`${E}/${e.id}/sessions`);
  });
  return (
    <Page back={back} eyebrow={e.name} title={s ? "Edit session" : "New session"}>
      <Input label="Session title" maxLength={120} value={f.title} onChange={(x) => set({ title: x.target.value })} />
      <div className="rs-g2">
        <Input label="Date" type="date" min={e.startsOn} max={e.endsOn} value={f.on} onChange={(x) => set({ on: x.target.value })} />
        <Input label="Start time" type="time" value={f.at} onChange={(x) => set({ at: x.target.value })} />
      </div>
      <div className="rs-g2">
        <Input label="Length in minutes" inputMode="numeric" maxLength={3} value={f.minutes} onChange={(x) => set({ minutes: x.target.value.replace(/\D/g, "") })} />
        <Input label="Host name" maxLength={120} value={f.host} onChange={(x) => set({ host: x.target.value })} />
      </div>
      <div className="rs-sm">Type the time in your own time zone. Everyone sees it in theirs.</div>
      {team.length > 1 && <Select label="Run by" value={f.facilitatorId} onChange={(x) => set({ facilitatorId: x.target.value })} options={[["", "Organizers"], ...team.filter((p) => p.role === "facilitator").map((p): [string, string] => [p.personId, p.name])]} />}
      <Select label="Where it happens" value={f.place} onChange={(x) => set({ place: x.target.value as typeof f.place })} options={[["online", "Online in DaveUp"], ["in_person", "In person"], ["both", "Both"]]} />
      {place && <Input label="Venue" maxLength={160} value={f.venue} onChange={(x) => set({ venue: x.target.value })} />}
      <Box>
        {online && <><Check on={f.waitingRoom} set={(waitingRoom) => set({ waitingRoom })}>Use a waiting room</Check><Check on={f.video} set={(video) => set({ video })}>Allow camera video</Check></>}
        <Check on={f.attendance} set={(attendance) => set({ attendance })}>Take attendance for this session</Check>
        {place && f.attendance && <Check on={f.selfCheckin} set={(selfCheckin) => set({ selfCheckin })}>Use QR self check-in</Check>}
      </Box>
      {online && f.attendance && <Select label="Present online when time in the meeting is at least" value={f.minPercent} onChange={(x) => set({ minPercent: x.target.value })} options={["50", "60", "75", "90"].map((p): [string, string] => [p, `${p}%`])} />}
      {m.view}
      <Btn disabled={!ready || m.busy} onClick={() => void save()}>Save session</Btn>
      {s && <Confirm label="Delete session" title="Delete this session?" text="Its attendance is deleted too. Materials stay in the event library." yes="Delete" onYes={async () => { await api(`/events/sessions/${s.id}`, { method: "DELETE" }); router.replace(`${E}/${e.id}/sessions`); }} />}
    </Page>
  );
}

// ---- Attendance ----

const HOW = { code: "Scanned the code", online: "Time in the meeting", organizer: "Marked by an organizer" } as const;
export function SessionAttendance({ id, sessionId }: { id: string; sessionId: string }) {
  return (
    <With id={id} back={`${E}/${id}/sessions`} title="Attendance">
      {(e) => {
        const s = e.sessions.find((x) => x.id === sessionId);
        if (!s || !s.canHost) return <Page back={`${E}/${id}/sessions`} title="Attendance"><div className="jr-empty">{s ? "Only those who run this session see its attendance." : "This session was removed."}</div></Page>;
        return <Register e={e} s={s} />;
      }}
    </With>
  );
}
function Register({ e, s }: { e: EventDto; s: EventSessionDto }) {
  const res = useApi<EventAttendeeDto[]>(s.attendance ? `/events/sessions/${s.id}/attendance` : null);
  const [v, setV] = useState<Record<string, boolean | null>>({});
  const [reason, setReason] = useState("");
  const m = useMsg();
  const online = s.place !== "in_person";
  const people = res.data ?? [];
  const val = (p: EventAttendeeDto) => (p.personId in v ? v[p.personId]! : p.present);
  const changed = people.filter((p) => val(p) !== p.present);
  const needs = changed.some((p) => p.method === "code" || p.method === "online");
  const count = (x: boolean | null) => people.filter((p) => val(p) === x).length;
  return (
    <Page back={`${E}/${e.id}/sessions`} eyebrow={`${when(s.startsAt)} · ${placeOf(s)}`} title={s.title}>
      {online && !s.ended && <Go href={`${E}/${e.id}/room/${s.id}`}>Open the meeting</Go>}
      {s.place !== "online" && s.selfCheckin && s.attendance && <Go href={`${E}/${e.id}/sessions/${s.id}/code`} kind={online ? "line" : "primary"}>Show check-in QR code</Go>}
      {!s.attendance ? <div className="rs-mut">Attendance is off for this session.</div> : !res.data ? <Wait error={res.error} retry={res.reload} back={E} /> : (
        <>
          <div className="rs-mut">{online ? `Filled in from time in the meeting. Present needs ${Math.ceil((s.minutes * s.minPercent) / 100)} of ${s.minutes} minutes. ` : "Mark people yourself when they cannot scan. "}Not marked is not the same as absent.</div>
          {people.map((p) => (
            <Box key={p.personId}>
              <b>{p.name}</b>
              <div className="rs-sm">{[online && p.minutes > 0 && `${p.minutes} min`, p.method && HOW[p.method]].filter(Boolean).join(" · ") || "No record yet"}</div>
              {p.mistake && <div className="jr-quote">“{p.mistake}”</div>}
              <Seg label={`Attendance for ${p.name}`} value={val(p) === null ? "none" : val(p) ? "yes" : "no"} options={[["yes", "Present"], ["no", "Absent"], ["none", "Not marked"]]} onChange={(x) => setV({ ...v, [p.personId]: x === "none" ? null : x === "yes" })} />
            </Box>
          ))}
          {!people.length && <div className="jr-empty">Nobody has joined this event yet.</div>}
          {people.length > 0 && <div style={{ fontSize: 13, fontWeight: 700 }}>{count(true)} present · {count(false)} absent · {count(null)} not marked</div>}
          {changed.length > 0 && <Input label={needs ? "Reason for correction" : "Note (optional)"} maxLength={300} value={reason} onChange={(x) => setReason(x.target.value)} />}
          {m.view}
          {people.length > 0 && <Btn disabled={m.busy || !changed.length || (needs && !reason.trim())} onClick={() => void m.run(async () => { res.setData(await api<EventAttendeeDto[]>(`/events/sessions/${s.id}/attendance`, { method: "PUT", body: { marks: changed.map((p) => ({ personId: p.personId, present: val(p) })), reason: reason.trim() || undefined } })); setV({}); setReason(""); return "Saved with your name and the time."; })}>Save attendance</Btn>}
        </>
      )}
      {e.role === "organizer" && <TextLink href={`${E}/${e.id}/sessions/${s.id}/edit`}>Edit session</TextLink>}
    </Page>
  );
}

export function EventCode({ id, sessionId }: { id: string; sessionId: string }) {
  const back = `${E}/${id}/sessions/${sessionId}`;
  return (
    <Page back={back} eyebrow="Show this to attendees" title="Check-in code">
      <HostCodeView read={`/events/sessions/${sessionId}/code`} write={`/events/sessions/${sessionId}/code`} page={`${E}/check-in/${sessionId}`} />
      <TextLink href={back}>Mark someone manually</TextLink>
    </Page>
  );
}

export function EventCheckIn({ sessionId }: { sessionId: string }) {
  const [done, setDone] = useState<{ at: string; title: string; eventId: string } | null>(null);
  if (!done) return <Page back={E} title="Check in"><CheckInView sessionId={sessionId} url={`/events/sessions/${sessionId}/check-in`} who="organizer" onDone={setDone} /></Page>;
  return (
    <Page back={`${E}/${done.eventId}/sessions`} eyebrow={done.title} title="Checked in">
      <Box><div className="rs-lead" style={{ color: "var(--ok)" }}>You are checked in</div><div>{longWhen(done.at)}</div><div className="rs-mut">Scanning again does not add a second record.</div></Box>
      <Go href={`${E}/${done.eventId}/attendance`} kind="line">My attendance</Go>
      <Go href={`${E}/${done.eventId}/sessions`}>Done</Go>
    </Page>
  );
}

export function EventMyAttendance({ id }: { id: string }) {
  return <With id={id} back={`${E}/${id}/sessions`} title="My attendance">{(e, _set, reload) => <MineBody e={e} reload={reload} />}</With>;
}
function MineBody({ e, reload }: { e: EventDto; reload: () => void }) {
  const rows = e.sessions.filter((s) => s.mine);
  const [sid, setSid] = useState(rows[0]?.id ?? "");
  const [note, setNote] = useState("");
  const m = useMsg();
  return (
    <Page back={`${E}/${e.id}/sessions`} eyebrow={e.name} title="My attendance">
      {rows.map((s) => <Row key={s.id} icon={s.place === "in_person" ? "people" : "live"} title={s.title} sub={[s.place === "in_person" ? "In person" : `Online · ${s.mine!.minutes} of ${s.minutes} minutes`, s.mine!.method && HOW[s.mine!.method], s.mine!.mistakeSent && "Mistake reported"].filter(Boolean).join(" · ")} tag={s.mine!.present ? "Present" : s.mine!.present === false ? "Absent" : "Not marked"} tone={s.mine!.present ? "ok" : s.mine!.present === false ? "wn" : "t2"} />)}
      {!rows.length && <div className="jr-empty">No session of this event takes attendance.</div>}
      <div className="rs-mut">Only you, and the organizers allowed to manage attendance, see your record.</div>
      {rows.length > 0 && e.role === "attendee" && (
        <>
          <h2>Something wrong?</h2>
          {rows.length > 1 && <Select label="Session" value={sid} onChange={(x) => setSid(x.target.value)} options={rows.map((s): [string, string] => [s.id, s.title])} />}
          <Area label="Tell the organizer" rows={3} maxLength={500} value={note} onChange={(x) => (setNote(x.target.value), m.say(""))} />
          {m.view}
          <Btn kind="line" disabled={m.busy || !note.trim()} onClick={() => void m.run(async () => { await api(`/events/${e.id}/mistake`, { method: "POST", body: { sessionId: sid, note: note.trim() } }); setNote(""); reload(); return "Sent to the organizer."; })}>Report a mistake</Btn>
        </>
      )}
    </Page>
  );
}
