"use client";
// Share and manage access, add people or a Space, what is shared with me, a
// shared entry with its comments, leaving, and reporting or blocking.
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ACCESS_LABEL,
  ACCESS_LEVELS,
  ACCESS_PHRASE,
  JOURNAL_KIND_LABEL,
  REPORT_REASONS,
  REPORT_REASON_LABEL,
  type AccessDto,
  type AccessLevel,
  type PickDto,
  type ReportReason,
  type SharedEntryDto,
  type SharedItemDto,
  type ShareTarget,
} from "@daveup/shared";
import { api, useApi } from "@/lib/api";
import { useSession } from "@/lib/session";
import { RichText } from "../journal/formParts";
import { Area, Box, Btn, Check, Go, Input, Row, Tag, TextBtn, TextLink, plural, useMsg } from "../resources/kit";
import { Answers } from "./Answers";
import { EntryMaterials } from "./Materials";
import { Av, Chips, Comments, Confirm, MORE, IconGo, Named, Page, Seg, Wait } from "./kit";

const WHAT = { entry: "entry", project: "project", board: "board", note: "note" } as const;
export const homeOf = (type: AccessDto["type"], id: string, mine: boolean) => (type === "entry" ? (mine ? `/journal/${id}` : `/journal/shared/${id}`) : `/journal/${type === "project" ? "projects" : type === "board" ? "boards" : "notes"}/${id}`);
const levels = ACCESS_LEVELS.map((l) => [l, ACCESS_LABEL[l]] as const);

/** Who has access: change it, remove it, or answer someone asking to edit. */
export function ShareAccess({ target, id }: { target: ShareTarget; id: string }) {
  const res = useApi<AccessDto>(`/together/${target}/${id}/access`);
  const m = useMsg();
  const a = res.data;
  if (!a) return <Page back="/journal" title="Share"><Wait error={res.error} retry={res.reload} /></Page>;
  const url = `/together/${target}/${id}/access`;
  const change = (accessId: string, level: AccessLevel) => m.run(async () => (res.setData(await api<AccessDto>(`${url}/${accessId}`, { method: "PATCH", body: { level } })), "Access saved"));
  const owner = a.mine === "owner";
  const personal = target === "items" && !a.churchName;
  return (
    <Page close={homeOf(a.type, id, owner)} eyebrow={`${a.title} · ${a.type === "entry" ? "This entry only" : a.type[0]!.toUpperCase() + a.type.slice(1)}`} title="Share">
      {owner && !personal && <Go href={`/journal/share/${target}/${id}/add`}>+ Add people or Space</Go>}
      {personal && <Box><b>Only you</b><div className="rs-mut">This {WHAT[a.type]} is personal. To work with others, create one that belongs to your organization.</div></Box>}
      {a.access.filter((r) => r.wantsEdit).map((r) => (
        <Box key={r.id}>
          <b>{r.name} asks to edit</b>
          <div className="rs-g2">
            <Btn disabled={m.busy} onClick={() => void change(r.id, "edit")}>Approve Edit</Btn>
            <Btn kind="line" disabled={m.busy} onClick={() => void change(r.id, r.level)}>Keep {ACCESS_LABEL[r.level]}</Btn>
          </div>
        </Box>
      ))}
      <h2>Who has access</h2>
      <Box>
        <div className="jr-line">
          <Av id={a.ownerId} name={a.ownerName} />
          <div className="mid"><b>{owner ? "You" : a.ownerName}</b></div>
          <span className="rs-sm">Owner</span>
        </div>
        {a.access.map((r) => (
          <div key={r.id} className="jr-line">
            <Av id={r.personId ?? r.spaceId!} name={r.name} />
            <div className="mid">
              <b>{r.name}</b>
              <span className="s">{r.spaceId ? `Space · ${plural(r.people, "person", "people")}` : "Individual"}</span>
            </div>
            <select
              aria-label={`Access for ${r.name}`}
              value={r.level}
              disabled={m.busy}
              onChange={(e) => (e.target.value === "remove" ? void m.run(async () => (res.setData(await api<AccessDto>(`${url}/${r.id}`, { method: "DELETE" })), `${r.name} no longer has access`)) : void change(r.id, e.target.value as AccessLevel))}
            >
              {levels.map(([l]) => <option key={l} value={l}>{ACCESS_PHRASE[l]}</option>)}
              <option value="remove">{r.spaceId ? "Stop sharing" : "Remove access"}</option>
            </select>
          </div>
        ))}
      </Box>
      {!owner && <div className="rs-mut">Only the owner sees and changes who has access.</div>}
      {m.view}
      <Box>
        <b>Access levels</b>
        <div className="rs-mut">View: read. Comment: read and comment. Edit: change content, but not access or deletion. Owner: everything.</div>
        {a.type === "entry" && <div className="rs-mut">Folders, other entries and private links are not shared. You can stop sharing at any time.</div>}
      </Box>
    </Page>
  );
}

export function ShareAdd({ target, id }: { target: ShareTarget; id: string }) {
  const router = useRouter();
  const { me } = useSession();
  const res = useApi<AccessDto>(`/together/${target}/${id}/access`);
  const [q, setQ] = useState("");
  const [find, setFind] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setFind(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const org = me?.membership?.status === "approved";
  const pick = useApi<PickDto>(org ? `/together/people?q=${encodeURIComponent(find)}` : null);
  const [chosen, setChosen] = useState<{ id: string; name: string; space?: number }[]>([]);
  const [level, setLevel] = useState<AccessLevel>("view");
  const [note, setNote] = useState("");
  const [post, setPost] = useState(false);
  const m = useMsg();
  const a = res.data;
  const back = `/journal/share/${target}/${id}`;
  if (!a) return <Page back={back} title="Add people"><Wait error={res.error} retry={res.reload} /></Page>;
  if (!org)
    return (
      <Page close={back} eyebrow={a.title} title="Add people">
        <Box><b>Sharing in the app needs an organization</b><div className="rs-mut">You can still send a copy yourself from the entry&apos;s options.</div></Box>
        <Go href="/start?choose=1">Join or set up an organization</Go>
      </Page>
    );
  const has = new Set(a.access.map((r) => r.personId ?? r.spaceId));
  const toggle = (x: (typeof chosen)[number]) => setChosen(chosen.some((c) => c.id === x.id) ? chosen.filter((c) => c.id !== x.id) : [...chosen, x]);
  const line = (x: (typeof chosen)[number], sub: string) => {
    const on = chosen.some((c) => c.id === x.id);
    return (
      <div key={x.id} className="jr-line">
        <Av id={x.id} name={x.name} />
        <div className="mid"><b>{x.name}</b><span className="s">{sub}</span></div>
        {has.has(x.id) ? <Tag tone="t2">Has access</Tag> : <button type="button" className="jr-chip" aria-pressed={on} aria-label={`${on ? "Remove" : "Add"} ${x.name}`} onClick={() => toggle(x)}>{on ? "Selected" : "Add"}</button>}
      </div>
    );
  };
  const names = chosen.map((c) => c.name).join(", ");
  return (
    <Page close={back} eyebrow={a.type === "entry" ? `${a.title} · This entry only` : "Within this organization"} title="Add people">
      <Input label="Search people or Spaces" placeholder="Name or Space" value={q} onChange={(e) => setQ(e.target.value)} />
      {!pick.data ? (
        pick.error ? <Wait error={pick.error} retry={pick.reload} /> : <div className="rs-sk" />
      ) : (
        <Box>
          {pick.data.people.map((p) => line({ id: p.personId, name: p.name }, "Same organization"))}
          {pick.data.spaces.map((s) => line({ id: s.spaceId, name: s.name, space: s.people }, `Space · ${plural(s.people, "person", "people")}`))}
          {!pick.data.people.length && !pick.data.spaces.length && <div className="rs-mut">{find ? "Nobody by that name in this organization." : "Nobody else is in this organization yet."}</div>}
        </Box>
      )}
      <Named label="Access"><Seg label="Access" value={level} options={levels} onChange={setLevel} /></Named>
      <Area label="Message (optional)" rows={2} maxLength={300} placeholder="Add a short note" value={note} onChange={(e) => setNote(e.target.value)} />
      {chosen.some((c) => c.space) && <Check on={post} set={setPost}>Post a link in the Space (members still need access)</Check>}
      {chosen.length > 0 && <Box><b>Check before sharing</b><div className="rs-mut">{names} will get {ACCESS_LABEL[level]} access to this {WHAT[a.type]}{a.type === "entry" ? " only" : ""}.</div></Box>}
      {m.view}
      <Btn
        disabled={!chosen.length || m.busy}
        onClick={() => void m.run(async () => {
          await api(`/together/${target}/${id}/access`, { method: "POST", body: { personIds: chosen.filter((c) => !c.space).map((c) => c.id), spaceIds: chosen.filter((c) => c.space).map((c) => c.id), level, message: note.trim() || undefined, post } });
          router.push(back);
        })}
      >
        Share
      </Btn>
    </Page>
  );
}

export function SharedWithMe() {
  const res = useApi<SharedItemDto[]>("/together/shared-with-me");
  const [show, setShow] = useState<"all" | "entry" | "project" | "board" | "note">("all");
  const rows = (res.data ?? []).filter((r) => show === "all" || r.type === show);
  const icon = { entry: "book", project: "folder", board: "image", note: "reading" } as const;
  return (
    <Page back="/journal" title="Shared with me" big>
      <Chips label="Show" value={show} options={[["all", "All"], ["entry", "Entries"], ["project", "Projects"], ["board", "Boards"], ["note", "Notes"]]} onChange={setShow} />
      {!res.data ? <Wait error={res.error} retry={res.reload} /> : !rows.length ? <div className="jr-empty">Nothing here yet. When someone shares something with you, you will find it here.</div> : rows.map((r) => (
        <Row key={r.id} icon={icon[r.type]} title={r.title} sub={`${r.type === "entry" ? JOURNAL_KIND_LABEL[r.kind!] : { project: "Project", board: "Vision board", note: "Team note" }[r.type]} · From ${r.ownerName} · ${ACCESS_PHRASE[r.level]}`} href={homeOf(r.type, r.id, false)} />
      ))}
      <div className="rs-mut">Shared items stay with their owner. Your own Journal does not change.</div>
    </Page>
  );
}

const report = (p: { type: string; id: string; about: string; name: string; back: string }) => `/journal/report?${new URLSearchParams(p)}`;

/** Leave, ask to edit, and report: the footer of anything shared with me. */
export function SharedFooter({ target, id, type, level, ownerId, ownerName }: { target: ShareTarget; id: string; type: AccessDto["type"]; level: AccessLevel | "owner"; ownerId: string; ownerName: string }) {
  const router = useRouter();
  const m = useMsg();
  if (level === "owner") return null;
  return (
    <>
      {m.view}
      {level !== "edit" && <TextBtn disabled={m.busy} onClick={() => void m.run(async () => (await api(`/together/${target}/${id}/ask-to-edit`, { method: "POST" }), `${ownerName} has been asked. You can keep reading.`))}>Ask to edit</TextBtn>}
      <Confirm
        label={`Leave this ${WHAT[type]}`}
        title={`Leave this ${WHAT[type]}?`}
        text="You lose access now. Your comments stay, with your name. Your private notes are not affected. The owner can invite you again."
        yes="Leave"
        onYes={async () => { await api(`/together/${target}/${id}/leave`, { method: "POST" }); router.replace("/journal/shared"); }}
      />
      <TextLink href={report({ type, id, about: ownerId, name: ownerName, back: homeOf(type, id, false) })}>Report or block</TextLink>
    </>
  );
}

export function SharedEntry({ id }: { id: string }) {
  const res = useApi<SharedEntryDto>(`/together/entries/${id}`);
  const { me } = useSession();
  const [edit, setEdit] = useState<{ title: string; body: string } | null>(null);
  const m = useMsg();
  const e = res.data;
  if (!e) return <Page back="/journal/shared" title="Shared entry"><Wait error={res.error} retry={res.reload} back="/journal/shared" /></Page>;
  const mine = me?.person.id === e.ownerId;
  const people = e.people.filter((p) => p.personId !== me?.person.id);
  return (
    <Page back={mine ? `/journal/${id}` : "/journal/shared"} eyebrow={`${JOURNAL_KIND_LABEL[e.kind]} · ${mine ? "Yours" : e.ownerName}${mine ? "" : ` · ${{ view: "You can view", comment: "You can comment", edit: "You can edit" }[e.level]}`}`} title={e.title || "Untitled entry"} right={mine ? <IconGo href={`/journal/share/entries/${id}`} label="Manage access" d={MORE} /> : undefined}>
      {edit ? (
        <>
          <Input label="Title" maxLength={120} value={edit.title} onChange={(x) => setEdit({ ...edit, title: x.target.value })} />
          <Area label="What it says" rows={10} maxLength={20000} value={edit.body} onChange={(x) => setEdit({ ...edit, body: x.target.value })} />
          {m.view}
          <Btn disabled={m.busy || !edit.body.trim()} onClick={() => void m.run(async () => { res.setData(await api<SharedEntryDto>(`/together/entries/${id}`, { method: "PUT", body: { title: edit.title.trim() || null, body: edit.body.trim(), updatedAt: e.updatedAt } })); setEdit(null); return "Saved. The earlier version is kept."; })}>Save changes</Btn>
          <TextBtn onClick={() => setEdit(null)}>Cancel</TextBtn>
        </>
      ) : (
        <>
          <Box><div className="rs-text"><RichText text={e.body} /></div></Box>
          <Answers kind={e.kind} details={e.details} body={e.body} />
          <EntryMaterials entryId={id} canAdd={false} />
          {m.view}
          {e.level === "edit" && !mine && <Btn kind="line" onClick={() => setEdit({ title: e.title ?? "", body: e.body })}>Edit</Btn>}
        </>
      )}
      <Comments target="entries" id={id} people={people} can={mine || e.level !== "view"} owner={mine} quotes />
      {!mine && <SharedFooter target="entries" id={id} type="entry" level={e.level} ownerId={e.ownerId} ownerName={e.ownerName} />}
    </Page>
  );
}

export function ReportBlock() {
  const q = useSearchParams();
  const router = useRouter();
  const { me } = useSession();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState("");
  const [tell, setTell] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [sent, setSent] = useState(false);
  const m = useMsg();
  const [name, about] = [q.get("name") || "this person", q.get("about")];
  // Only a path inside the app.
  const back = /^\/(?!\/)/.test(q.get("back") ?? "") ? q.get("back")! : "/journal";
  return (
    <Page close={back} eyebrow={name} title="Report or block">
      {sent ? (
        <Box><b>Report sent</b><div className="rs-mut">Thank you. DaveUp Support will look at it. {name} is not told who reported.</div></Box>
      ) : (
        <>
          <Named label="What is wrong?"><Chips wrap label="What is wrong?" value={reason} options={REPORT_REASONS.map((r) => [r, REPORT_REASON_LABEL[r]] as const)} onChange={setReason} /></Named>
          <Area label="Details (optional)" rows={3} maxLength={2000} placeholder="Tell us what happened" value={details} onChange={(e) => setDetails(e.target.value)} />
          <div className="rs-mut">This goes to DaveUp Support.</div>
          {me?.membership?.status === "approved" && <Check on={tell} set={setTell}>Also tell my organization&apos;s administrators, unless the report is about one of them</Check>}
        </>
      )}
      {about && (
        <Box>
          <b>Block {name}</b>
          <div className="rs-mut">Stops new invites, mentions and direct messages. They are not told.</div>
          <Btn kind="danger" disabled={m.busy || blocked} onClick={() => void m.run(async () => { await api("/blocks", { method: "POST", body: { personId: about } }); setBlocked(true); return `${name} is blocked. You can undo this in your account.`; })}>{blocked ? "Blocked" : "Block"}</Btn>
        </Box>
      )}
      <div className="rs-mut">If someone is in immediate danger, contact local emergency services.</div>
      {m.view}
      {sent ? <Btn onClick={() => router.push(back)}>Done</Btn> : (
        <Btn disabled={!reason || m.busy} onClick={() => void m.run(async () => { await api("/reports", { method: "POST", body: { reason, details, aboutId: about, targetType: q.get("type") ?? "person", targetId: q.get("id"), tellAdmins: tell } }); setSent(true); })}>Send report</Btn>
      )}
    </Page>
  );
}
