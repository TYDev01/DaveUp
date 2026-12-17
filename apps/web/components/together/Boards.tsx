"use client";
// Vision boards: dreams as cards. Mine stay private; a shared board belongs
// to the organization and is separate, with cards copied into it.
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  BOARD_GROUPS,
  BOARD_GROUP_LABEL,
  BOARD_REVIEWS,
  BOARD_TEMPLATES,
  CARD_KINDS,
  CARD_KIND_LABEL,
  CARD_STATUSES,
  CARD_STATUS_LABEL,
  type BoardCardDto,
  type BoardDto,
  type BoardGroup,
  type BoardReview,
  type CardDto,
  type CardKind,
  type CardStatus,
  type JournalFileDto,
  type JournalListDto,
} from "@daveup/shared";
import { api, useApi } from "@/lib/api";
import { loadReminders, localDay, saveReminders } from "@/lib/reminders";
import { useSession } from "@/lib/session";
import { Area, Box, Btn, Check, Go, Input, Row, Select, TextBtn, TextLink, dayOf, plural, shortDay, useMsg } from "../resources/kit";
import { taskLine } from "./Projects";
import { SharedFooter } from "./Share";
import { Chips, Comments, Confirm, FilePick, IconGo, MORE, Named, Page, Seg, SegLinks, Wait } from "./kit";

const B = "/journal/boards";
const useBoard = (id: string) => useApi<BoardDto>(`/boards/${id}`);
const canEdit = (b: BoardDto) => b.mine === "owner" || b.mine === "edit";
/** A card keeps the colour of its life area; photos carry their own. */
const toneAt = (c: CardDto, areas: string[]) => (c.photoUrl ? "" : ["b", "c", "d", "e"][Math.max(0, areas.indexOf(c.area ?? "")) % 4]!);
const when = (c: CardDto) => (c.status === "achieved" && c.achievedOn ? shortDay(c.achievedOn) : c.targetOn ? new Date(`${c.targetOn}T12:00:00`).toLocaleDateString("en-GB", { month: "short", year: "numeric" }) : c.targetYear ? String(c.targetYear) : "");

function BoardRow({ b }: { b: BoardCardDto }) {
  return <Row icon={b.shared ? "people" : "image"} title={b.title} sub={[plural(b.cards, "card"), b.shared ? plural(b.members, "member") : "Only me", b.mine !== "owner" && `From ${b.ownerName}`].filter(Boolean).join(" · ")} href={`${B}/${b.id}`} />;
}

export function Boards() {
  const res = useApi<BoardCardDto[]>("/boards");
  const { me } = useSession();
  if (!res.data) return <Page back="/journal" title="Vision boards" big><Wait error={res.error} retry={res.reload} /></Page>;
  if (!res.data.length) return <BoardStart first />;
  const [mine, shared] = [res.data.filter((b) => !b.shared), res.data.filter((b) => b.shared)];
  const org = me?.membership?.status === "approved";
  return (
    <Page back="/journal" eyebrow="See it. Plan it. Live it." title="Vision boards" big>
      <SegLinks label="Vision" value="board" options={[["write", "Write", "/journal/new?kind=vision"], ["board", "Board", B]]} />
      {mine.map((b) => <BoardRow key={b.id} b={b} />)}
      <Go href={`${B}/new`}>+ New board</Go>
      {(org || shared.length > 0) && <h2>Shared boards</h2>}
      {shared.map((b) => <BoardRow key={b.id} b={b} />)}
      {org && !shared.length && <div className="rs-mut">A family, team or organization can keep one together. Your own boards stay private.</div>}
      {org && <Go href={`${B}/shared`} kind="line">+ New shared board</Go>}
    </Page>
  );
}

const thisYear = () => new Date().getFullYear();
export function BoardStart({ first }: { first?: boolean }) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [year, setYear] = useState(String(new Date().getMonth() > 9 ? thisYear() + 1 : thisYear()));
  const m = useMsg();
  const start = (t: (typeof BOARD_TEMPLATES)[number]) => m.run(async () => {
    const y = Number(year) || null;
    const b = await api<BoardDto>("/boards", { method: "POST", body: { title: title.trim() || `${t.id === "blank" ? "My board" : t.label}${y ? ` ${y}` : ""}`, year: y, areas: t.areas } });
    router.replace(`${B}/${b.id}`);
  });
  return (
    <Page back={first ? "/journal" : B} eyebrow="See it. Plan it. Live it." title="Create a vision board" big>
      {first && <SegLinks label="Vision" value="board" options={[["write", "Write", "/journal/new?kind=vision"], ["board", "Board", B]]} />}
      <Input label="Board name" placeholder={`My Year ${year}`.trim()} maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
      <Input label="Target year (optional)" inputMode="numeric" maxLength={4} value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, ""))} />
      <h2>Start with a template</h2>
      {BOARD_TEMPLATES.map((t) => <Row key={t.id} icon={t.id === "blank" ? "rules" : "image"} title={t.label} sub={t.areas.length ? t.areas.join(", ") : "Add your own life areas"} onClick={() => !m.busy && void start(t)} />)}
      {m.view}
      <div className="rs-mut">Boards are private by default. Templates add areas, not goals.</div>
    </Page>
  );
}

const QUESTIONS = ["What moved?", "What needs a next step?", "What has changed?"];
function ReviewDue({ b, set }: { b: BoardDto; set: (b: BoardDto) => void }) {
  const m = useMsg();
  if (b.review === "off" || !b.reviewOn || b.reviewOn > localDay(new Date())) return null;
  const done = () => m.run(async () => {
    // The next review keeps the same day of the month, from today on.
    const d = new Date(`${b.reviewOn}T12:00:00`);
    const day = d.getDate();
    do {
      d.setDate(1);
      d.setMonth(d.getMonth() + (b.review === "monthly" ? 1 : 3));
      d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
    } while (localDay(d) <= localDay(new Date()));
    const next = await api<BoardDto>(`/boards/${b.id}`, { method: "PATCH", body: { reviewOn: localDay(d) } });
    remind(next);
    set(next);
  });
  return (
    <Box>
      <b>Time to review this board</b>
      <div className="rs-mut">{QUESTIONS.join(" ")}</div>
      {m.view}
      <div className="rs-g2">
        <Go href={`/journal/new?${new URLSearchParams({ kind: "reflection", title: `${b.title} review`, body: QUESTIONS.map((q) => `${q}\n`).join("\n") })}`} kind="line">Write it down</Go>
        <Btn disabled={m.busy} onClick={() => void done()}>Reviewed</Btn>
      </div>
    </Box>
  );
}

export function Board({ id }: { id: string }) {
  const res = useBoard(id);
  const [area, setArea] = useState("");
  const b = res.data;
  if (!b) return <Page back={B} title="Vision board"><Wait error={res.error} retry={res.reload} back={B} /></Page>;
  const owner = b.people.find((p) => p.level === "owner");
  const cards = b.items.filter((c) => !area || c.area === area);
  return (
    <Page back={B} eyebrow={b.shared ? `Shared board · ${plural(b.members, "member")}` : "Vision board · Only me"} title={b.title} big right={canEdit(b) ? <IconGo href={`${B}/${id}/settings`} label="Board settings" d={MORE} /> : undefined}>
      {!b.shared && <SegLinks label="Vision" value="board" options={[["write", "Write", "/journal/new?kind=vision"], ["board", "Board", `${B}/${id}`]]} />}
      <ReviewDue b={b} set={res.setData} />
      {(b.areas.length > 0 || canEdit(b)) && (
        <Chips label="Life areas" value={area} options={[["", "All"], ...b.areas.map((a) => [a, a] as const)]} onChange={setArea}>
          {canEdit(b) && <Link href={`${B}/${id}/areas`} className="jr-chip ac">Edit areas</Link>}
        </Chips>
      )}
      {cards.length ? (
        <div className="jr-board">
          {cards.map((c) => (
            <Link key={c.id} href={`${B}/${id}/card/${c.id}`} className={`jr-vc ${toneAt(c, b.areas)}`}>
              {c.photoUrl && <img src={c.photoUrl} alt="" loading="lazy" />}
              <span className="x">
                <small>{c.area ?? CARD_KIND_LABEL[c.kind]}</small>
                <b>{c.kind === "scripture" || c.kind === "statement" ? `“${c.title}”` : c.title}</b>
                <em>{[CARD_STATUS_LABEL[c.status], when(c)].filter(Boolean).join(" · ")}</em>
              </span>
            </Link>
          ))}
        </div>
      ) : (
        <div className="jr-empty">{area ? `No cards in ${area} yet.` : "Your board is ready. Add the first thing you can see ahead."}</div>
      )}
      {canEdit(b) && <Go href={`${B}/${id}/card/new${area ? `?area=${encodeURIComponent(area)}` : ""}`}>{b.shared ? "+ Add shared card" : "+ Add card"}</Go>}
      {b.items.length > 0 && <Go href={`${B}/${id}/export`} kind="line">Save as image</Go>}
      {b.shared ? <div className="rs-sm">Who added a card shows on its details.</div> : <TextLink href={B}>All boards</TextLink>}
      {b.shared && owner && <SharedFooter target="items" id={id} type="board" level={b.mine} ownerId={owner.personId} ownerName={owner.name} />}
    </Page>
  );
}

export function CardPage({ id, cardId }: { id: string; cardId: string }) {
  const router = useRouter();
  const { me } = useSession();
  const res = useBoard(id);
  const m = useMsg();
  const b = res.data;
  const home = `${B}/${id}`;
  const c = b?.items.find((x) => x.id === cardId);
  if (!b) return <Page back={home} title="Card details"><Wait error={res.error} retry={res.reload} back={B} /></Page>;
  if (!c) return <Page back={home} title="Card details"><div className="jr-empty">This card was removed from the board.</div></Page>;
  const can = canEdit(b);
  const url = `/boards/${id}/cards/${cardId}`;
  const patch = (body: object, said?: string) => m.run(async () => (res.setData(await api<BoardDto>(url, { method: "PATCH", body })), said));
  const tasks = b.tasks.filter((t) => t.cardId === cardId);
  const at = b.items.indexOf(c);
  return (
    <Page back={home} eyebrow={b.shared ? `Added by ${c.addedBy}` : b.title} title={b.shared ? c.title : "Card details"}>
      {c.photoUrl && <img className="jr-photo" src={c.photoUrl} alt="" />}
      <div>
        <div className="rs-eye ac">{(c.area ?? CARD_KIND_LABEL[c.kind]).toUpperCase()}</div>
        {!b.shared && <div className="rs-lead" style={{ fontSize: 22 }}>{c.title}</div>}
        {c.description && <div className="jr-pre">{c.description}</div>}
      </div>
      <Seg label="Status" value={c.status} disabled={!can || m.busy} options={CARD_STATUSES.map((s) => [s, CARD_STATUS_LABEL[s]] as const)} onChange={(s) => (s === c.status ? undefined : s === "achieved" ? router.push(`${home}/card/${cardId}/achieved`) : void patch({ status: s }))} />
      <Box>
        {c.achievedOn && <div className="jr-line"><span className="mid rs-mut">Achieved</span><b>{dayOf(c.achievedOn)}</b></div>}
        <div className="jr-line"><span className="mid rs-mut">Target date</span><b>{c.targetOn ? dayOf(c.targetOn) : "Not set"}</b></div>
        <div className="jr-line"><span className="mid rs-mut">Target year</span><b>{c.targetYear ?? "Not set"}</b></div>
      </Box>
      {c.goal && <Row icon="award" title={c.goal.title} sub="Linked goal" href={`/journal/${c.goal.id}`} />}
      <h2>Next steps</h2>
      {tasks.map((t) => <Row key={t.id} icon="check" title={t.title} sub={t.status === "done" ? "Done" : taskLine(t)} href={`/journal/tasks/${t.id}`} />)}
      {!tasks.length && <div className="rs-mut">What is one thing that would move this forward?</div>}
      {can && (
        <div className="rs-g2">
          <Go href={`/journal/tasks/new?${new URLSearchParams({ item: id, card: cardId, back: `${home}/card/${cardId}` })}`} kind="line">+ Next step</Go>
          {!b.shared && <Go href={`${home}/card/${cardId}/edit`} kind="line">{c.goal ? "Change goal" : "+ Link goal"}</Go>}
        </div>
      )}
      {can && (
        <>
          <Named label="Position on board">
            <div className="rs-g2">
              <Btn kind="line" disabled={m.busy || at === 0} onClick={() => void patch({ move: "earlier" }, "Moved earlier")}>Move earlier</Btn>
              <Btn kind="line" disabled={m.busy || at === b.items.length - 1} onClick={() => void patch({ move: "later" }, "Moved later")}>Move later</Btn>
            </div>
          </Named>
          {m.view}
          <Go href={`${home}/card/${cardId}/edit`}>Edit card</Go>
          <Confirm label="Remove card" title="Remove this card?" text="Linked goals, next steps and Journal memories stay where they are." yes="Remove" onYes={async () => { await api(url, { method: "DELETE" }); router.replace(home); }} />
        </>
      )}
      {b.shared && <Comments target="items" id={id} within={{ cardId }} people={b.people.filter((p) => p.personId !== me?.person.id)} can={b.mine !== "view"} owner={b.mine === "owner"} />}
    </Page>
  );
}

export function CardEdit({ id, cardId }: { id: string; cardId?: string }) {
  const res = useBoard(id);
  const back = `${B}/${id}${cardId ? `/card/${cardId}` : ""}`;
  const c = res.data?.items.find((x) => x.id === cardId);
  if (!res.data) return <Page close={back} title="Card"><Wait error={res.error} retry={res.reload} back={B} /></Page>;
  if (cardId && !c) return <Page close={`${B}/${id}`} title="Card"><div className="jr-empty">This card was removed from the board.</div></Page>;
  return <CardForm b={res.data} c={c} back={back} />;
}
function CardForm({ b, c, back }: { b: BoardDto; c?: CardDto; back: string }) {
  const router = useRouter();
  const q = useSearchParams();
  const goals = useApi<JournalListDto>(b.shared ? null : "/journal?kind=goal");
  const [f, setF] = useState({
    kind: c?.kind ?? ("photo" as CardKind),
    title: c?.title ?? "",
    description: c?.description ?? "",
    area: c?.area ?? (b.areas.includes(q.get("area") ?? "") ? q.get("area")! : ""),
    targetOn: c?.targetOn ?? "",
    targetYear: String(c?.targetYear ?? (c ? "" : (b.year ?? ""))),
    status: c?.status ?? ("dreaming" as CardStatus),
    sensitive: c?.sensitive ?? false,
    goalId: c?.goal?.id ?? "",
  });
  const [photo, setPhoto] = useState<{ id: string; name: string; url: string } | null>(c?.photoId ? { id: c.photoId, name: "Photo chosen", url: c.photoUrl! } : null);
  const m = useMsg();
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const save = () => m.run(async () => {
    const body = { ...f, title: f.title.trim(), description: f.description.trim(), area: f.area || null, targetOn: f.targetOn || null, targetYear: Number(f.targetYear) || null, goalId: f.goalId || null, photoId: photo?.id ?? null };
    await api(`/boards/${b.id}/cards${c ? `/${c.id}` : ""}`, { method: c ? "PATCH" : "POST", body });
    router.replace(back);
  });
  const mine = (goals.data?.entries ?? []).filter((g) => g.kind === "goal");
  return (
    <Page close={back} eyebrow={b.title} title={c ? "Edit card" : "Add card"}>
      <Named label="Card type"><Seg label="Card type" value={f.kind} options={CARD_KINDS.map((k) => [k, CARD_KIND_LABEL[k]] as const)} onChange={(kind) => set({ kind })} /></Named>
      {photo && <img className="jr-photo" src={photo.url} alt="The photo on this card" />}
      {(f.kind === "photo" || photo) && <FilePick photo file={photo} set={(x: JournalFileDto | null) => setPhoto(x)}>+ Choose a photo</FilePick>}
      <Input label="Card title" placeholder={f.kind === "scripture" ? "The verse, or where it is" : f.kind === "statement" ? "Say it as you see it" : "Add a title"} maxLength={160} value={f.title} onChange={(e) => set({ title: e.target.value })} />
      <Area label="Description (optional)" rows={3} maxLength={1000} placeholder="What does this look like?" value={f.description} onChange={(e) => set({ description: e.target.value })} />
      {b.areas.length > 0 && <Select label="Life area" value={f.area} onChange={(e) => set({ area: e.target.value })} options={[["", "No area"], ...b.areas.map((a): [string, string] => [a, a])]} />}
      <div className="rs-g2">
        <Input label="Target date" type="date" value={f.targetOn} onChange={(e) => set({ targetOn: e.target.value, ...(e.target.value ? { targetYear: e.target.value.slice(0, 4) } : {}) })} />
        <Input label="Target year" inputMode="numeric" maxLength={4} placeholder="Optional" value={f.targetYear} onChange={(e) => set({ targetYear: e.target.value.replace(/\D/g, "") })} />
      </div>
      {!b.shared && mine.length > 0 && <Select label="Linked goal (optional)" value={f.goalId} onChange={(e) => set({ goalId: e.target.value })} options={[["", "None"], ...mine.map((g): [string, string] => [g.id, g.title || g.body.slice(0, 60)])]} />}
      {!b.shared && !mine.length && <TextLink href="/journal/new?kind=goal">Create a goal to link</TextLink>}
      <Named label="Status"><Seg label="Status" value={f.status} options={CARD_STATUSES.map((s) => [s, CARD_STATUS_LABEL[s]] as const)} onChange={(status) => set({ status })} /></Named>
      <Box><Check on={f.sensitive} set={(sensitive) => set({ sensitive })}>Sensitive: hide when saving as image</Check></Box>
      {m.view}
      <Btn disabled={!f.title.trim() || m.busy} onClick={() => void save()}>Save card</Btn>
    </Page>
  );
}

export function Achieved({ id, cardId }: { id: string; cardId: string }) {
  const router = useRouter();
  const res = useBoard(id);
  const back = `${B}/${id}/card/${cardId}`;
  const c = res.data?.items.find((x) => x.id === cardId);
  const [on, setOn] = useState(() => localDay(new Date()));
  const [kind, setKind] = useState<"win" | "testimony">("win");
  const [title, setTitle] = useState("");
  const [story, setStory] = useState("");
  const [photo, setPhoto] = useState<JournalFileDto | null>(null);
  const m = useMsg();
  if (!c) return <Page close={back} title="You did it!"><Wait error={res.error} retry={res.reload} back={B} /></Page>;
  const save = (memory: boolean) => m.run(async () => {
    await api(`/boards/${id}/cards/${cardId}/achieved`, { method: "POST", body: { on, memory: memory ? { kind, title: title.trim(), story: story.trim(), photoId: photo?.id ?? null } : null } });
    router.replace(`${B}/${id}`);
  });
  return (
    <Page close={back} eyebrow={c.title} title="You did it!">
      <Box><div className="rs-lead" style={{ color: "var(--ok)" }}>Dream achieved</div></Box>
      <Input label="Date achieved" type="date" max={localDay(new Date())} value={on} onChange={(e) => setOn(e.target.value)} />
      <h2>Save a memory (optional)</h2>
      <Seg label="Memory" value={kind} options={[["win", "Win"], ["testimony", "Testimony"]]} onChange={setKind} />
      <Input label="Memory title" placeholder="Give this moment a name" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
      <Area label="Your story" rows={4} maxLength={5000} placeholder="What happened?" value={story} onChange={(e) => setStory(e.target.value)} />
      <FilePick photo file={photo} set={setPhoto}>+ Add a photo</FilePick>
      <div className="rs-mut">Saved to your Journal as Only me.</div>
      {m.view}
      <Btn disabled={!on || !story.trim() || m.busy} onClick={() => void save(true)}>Save achievement</Btn>
      <TextBtn disabled={!on || m.busy} onClick={() => void save(false)}>Mark achieved without a memory</TextBtn>
    </Page>
  );
}

export function Areas({ id }: { id: string }) {
  const res = useBoard(id);
  if (!res.data) return <Page close={`${B}/${id}`} title="Life areas"><Wait error={res.error} retry={res.reload} back={B} /></Page>;
  return <AreasForm b={res.data} />;
}
function AreasForm({ b }: { b: BoardDto }) {
  const router = useRouter();
  const [list, setList] = useState(b.areas.map((a) => ({ was: a as string | null, name: a })));
  const [add, setAdd] = useState("");
  const m = useMsg();
  const names = list.map((a) => a.name.trim().toLowerCase());
  const same = new Set(names).size !== names.length;
  const put = () => {
    const n = add.trim();
    if (!n) return;
    if (names.includes(n.toLowerCase())) return m.say("That area is already here.", true);
    setList([...list, { was: null, name: n }]);
    setAdd("");
  };
  return (
    <Page close={`${B}/${b.id}`} eyebrow="This board only" title="Life areas">
      {list.map((a, i) => (
        <div key={a.was ?? `new-${i}`} className="jr-line">
          <div className="mid"><label className="rs-f"><span className="sr-only">Life area {i + 1}</span><input maxLength={40} value={a.name} onChange={(e) => setList(list.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /></label></div>
          <TextBtn aria-label={`Remove ${a.name}`} onClick={() => setList(list.filter((_, j) => j !== i))}>Remove</TextBtn>
        </div>
      ))}
      {list.length < 12 && (
        <form className="jr-line" onSubmit={(e) => (e.preventDefault(), put())}>
          <div className="mid"><Input label="New area name" maxLength={40} value={add} onChange={(e) => setAdd(e.target.value)} /></div>
          <button type="submit" className="jr-chip ac" style={{ alignSelf: "flex-end" }}>Add area</button>
        </form>
      )}
      <div className="rs-mut">Removing an area keeps its cards under No area.</div>
      {same && <div className="rs-msg bad" role="alert">Two areas have the same name.</div>}
      {m.view}
      <Btn
        disabled={m.busy || same || names.some((n) => !n)}
        onClick={() => void m.run(async () => {
          await api(`/boards/${b.id}`, { method: "PATCH", body: { areas: list.map((a) => a.name.trim()), renamed: Object.fromEntries(list.filter((a) => a.was && a.was !== a.name.trim()).map((a) => [a.was!, a.name.trim()])) } });
          router.push(`${B}/${b.id}`);
        })}
      >
        Save areas
      </Btn>
    </Page>
  );
}

/** Review reminders ring on this device, like every reminder the person sets. */
function remind(b: BoardDto) {
  const rest = loadReminders().filter((r) => r.id !== `board-${b.id}`);
  const on = b.review !== "off" && b.reviewOn && b.reviewAt;
  saveReminders(on ? [...rest, { id: `board-${b.id}`, title: `Review ${b.title}`, time: b.reviewAt!, repeat: "once", type: "notification", snoozeMinutes: 10, sound: true, link: "journal", on: true, date: b.reviewOn! }] : rest);
}

export function BoardSettings({ id }: { id: string }) {
  const res = useBoard(id);
  if (!res.data) return <Page close={`${B}/${id}`} title="Board settings"><Wait error={res.error} retry={res.reload} back={B} /></Page>;
  return <SettingsForm b={res.data} />;
}
function SettingsForm({ b }: { b: BoardDto }) {
  const router = useRouter();
  const owner = b.mine === "owner";
  const [f, setF] = useState({ title: b.title, year: String(b.year ?? ""), review: b.review, reviewOn: b.reviewOn ?? "", reviewAt: b.reviewAt ?? "", group: b.group });
  const m = useMsg();
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const save = () => m.run(async () => {
    const next = await api<BoardDto>(`/boards/${b.id}`, { method: "PATCH", body: { title: f.title.trim(), year: Number(f.year) || null, ...(f.group ? { group: f.group } : {}), ...(owner ? { review: f.review, reviewOn: f.review === "off" ? null : f.reviewOn || null, reviewAt: f.review === "off" ? null : f.reviewAt || null } : {}) } });
    if (owner) remind(next);
    router.push(`${B}/${b.id}`);
  });
  return (
    <Page close={`${B}/${b.id}`} eyebrow={b.title} title="Board settings">
      <Input label="Board name" maxLength={120} value={f.title} onChange={(e) => set({ title: e.target.value })} />
      <Input label="Target year (optional)" inputMode="numeric" maxLength={4} value={f.year} onChange={(e) => set({ year: e.target.value.replace(/\D/g, "") })} />
      {f.group && <Named label="Board type"><Seg label="Board type" value={f.group} options={BOARD_GROUPS.map((g) => [g, BOARD_GROUP_LABEL[g]] as const)} onChange={(group) => set({ group })} /></Named>}
      {owner && (
        <>
          <Named label="Review reminder"><Seg<BoardReview> label="Review reminder" value={f.review} options={BOARD_REVIEWS.map((r) => [r, { off: "Off", monthly: "Monthly", quarterly: "Quarterly" }[r]] as const)} onChange={(review) => set({ review })} /></Named>
          {f.review !== "off" && (
            <>
              <div className="rs-g2">
                <Input label="Next review date" type="date" min={localDay(new Date())} value={f.reviewOn} onChange={(e) => set({ reviewOn: e.target.value })} />
                <Input label="Reminder time" type="time" value={f.reviewAt} onChange={(e) => set({ reviewAt: e.target.value })} />
              </div>
              <Box><b>At each review</b><div className="rs-mut">{QUESTIONS.join(" ")}</div></Box>
              <div className="rs-sm">The board shows when a review is due. With a time set, this device reminds you too while DaveUp is open.</div>
            </>
          )}
        </>
      )}
      <Row icon="rules" title="Life areas" sub="Rename, add or remove" href={`${B}/${b.id}/areas`} />
      {b.shared ? (
        <Row icon="people" title="Board members" sub={plural(b.members, "member")} href={`/journal/share/items/${b.id}`} />
      ) : (
        <>
          <div className="rs-mut">Access: Only me</div>
          <Row icon="people" title="Shared copy" sub="Choose cards to copy to a family, team or organization board" href={`${B}/shared?from=${b.id}`} />
        </>
      )}
      {m.view}
      <Btn disabled={m.busy || !f.title.trim() || (f.review !== "off" && !f.reviewOn)} onClick={() => void save()}>Save settings</Btn>
      {owner && <Confirm label="Delete board" title="Delete this board?" text="Its cards, next steps and comments are deleted. Goals and memories in your Journal stay." yes="Delete for good" onYes={async () => { await api(`/together/items/${b.id}`, { method: "DELETE" }); saveReminders(loadReminders().filter((r) => r.id !== `board-${b.id}`)); router.replace(B); }} />}
    </Page>
  );
}

/** A new shared board: empty, or a separate copy of cards I choose. */
export function SharedNew() {
  const router = useRouter();
  const q = useSearchParams();
  const { me } = useSession();
  const boards = useApi<BoardCardDto[]>("/boards");
  const [from, setFrom] = useState(q.get("from") ?? "");
  const src = useApi<BoardDto>(from ? `/boards/${from}` : null);
  const [title, setTitle] = useState("");
  const [group, setGroup] = useState<BoardGroup>("family");
  const [off, setOff] = useState<Record<string, boolean>>({});
  const m = useMsg();
  const org = me?.membership?.status === "approved" ? me.membership : null;
  if (!org)
    return (
      <Page close={B} title="Shared board">
        <Box><b>Shared boards belong to an organization</b><div className="rs-mut">Join or set one up to keep a board together. Your own boards work without one.</div></Box>
        <Go href="/start?choose=1">Join or set up an organization</Go>
      </Page>
    );
  const items = from && src.data?.id === from ? src.data.items : [];
  // Sensitive cards start unticked: they must be chosen on purpose.
  const on = (c: CardDto) => (c.id in off ? !off[c.id] : !c.sensitive);
  const chosen = items.filter(on).map((c) => c.id);
  const create = () => m.run(async () => {
    const b = await api<BoardDto>("/boards", { method: "POST", body: { title: title.trim(), year: src.data?.year ?? null, group, areas: from ? [] : [...BOARD_TEMPLATES.find((t) => t.id === (group === "family" ? "family" : "ministry"))!.areas], ...(chosen.length ? { copy: { boardId: from, cardIds: chosen } } : {}) } });
    router.replace(`/journal/share/items/${b.id}`);
  });
  return (
    <Page close={from && q.get("from") ? `${B}/${from}/settings` : B} eyebrow={from ? "Creates a separate shared copy" : `Belongs to ${org.churchName}`} title={from ? "Choose cards" : "New shared board"}>
      <Input label="Shared board name" placeholder="Our Family" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
      <Named label="Board type"><Seg label="Board type" value={group} options={BOARD_GROUPS.map((g) => [g, BOARD_GROUP_LABEL[g]] as const)} onChange={setGroup} /></Named>
      <Select label="Start with" value={from} onChange={(e) => (setFrom(e.target.value), setOff({}))} options={[["", "An empty board"], ...(boards.data ?? []).filter((b) => !b.shared).map((b): [string, string] => [b.id, `Cards from ${b.title}`])]} />
      {from && !src.data && <Wait error={src.error} retry={src.reload} back={B} />}
      {items.length > 0 && <Box>{items.map((c) => <Check key={c.id} on={on(c)} set={(v) => setOff({ ...off, [c.id]: !v })}>{c.title}{c.sensitive ? " (sensitive)" : ""}</Check>)}</Box>}
      {from && <div className="rs-mut">Goal links, tasks, memories and private sources are not copied. Changes do not sync between boards.</div>}
      {m.view}
      <Btn disabled={m.busy || !title.trim() || (!!from && !chosen.length)} onClick={() => void create()}>{from ? "Create shared copy" : "Create shared board"}</Btn>
    </Page>
  );
}

// ---- Save as image ----

const SIZE = { phone: [1080, 1920], square: [1080, 1080] } as const;
const loadImg = (src: string) => new Promise<HTMLImageElement | null>((r) => { const i = new Image(); i.onload = () => r(i); i.onerror = () => r(null); i.src = src; });

/** Word-wrap to at most `max` lines, with an ellipsis when it does not fit. */
function wrap(g: CanvasRenderingContext2D, text: string, width: number, max: number) {
  const out: string[] = [];
  let line = "";
  for (const w of text.split(/\s+/)) {
    const next = line ? `${line} ${w}` : w;
    if (g.measureText(next).width <= width || !line) line = next;
    else (out.push(line), (line = w));
  }
  out.push(line);
  if (out.length > max) { out.length = max; out[max - 1] += "…"; }
  return out.map((l) => { while (l.length > 2 && g.measureText(l).width > width) l = `${l.slice(0, -2)}…`; return l; });
}

async function draw(canvas: HTMLCanvasElement, b: BoardDto, cards: CardDto[], layout: keyof typeof SIZE, stale: () => boolean) {
  const [W, H] = SIZE[layout];
  const imgs = await Promise.all(cards.map((c) => (c.photoUrl ? loadImg(c.photoUrl) : null)));
  // Choosing quickly starts several; only the newest one paints.
  if (stale()) return;
  Object.assign(canvas, { width: W, height: H });
  const g = canvas.getContext("2d")!;
  const font = getComputedStyle(canvas).fontFamily;
  g.fillStyle = "#07090f";
  g.fillRect(0, 0, W, H);
  // A wallpaper leaves the top free for the clock.
  const top = layout === "phone" ? 430 : 130;
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.font = `800 52px ${font}`;
  g.fillText(wrap(g, b.title, W - 120, 1)[0]!, W / 2, top - 46);
  g.textAlign = "left";
  const cols = layout === "phone" ? (cards.length > 2 ? 2 : 1) : cards.length > 4 ? 3 : cards.length > 1 ? 2 : 1;
  const rows = Math.max(1, Math.ceil(cards.length / cols));
  const [gap, side] = [22, 50];
  const w = (W - side * 2 - gap * (cols - 1)) / cols;
  const h = Math.min(layout === "phone" ? 520 : 900, (H - top - (layout === "phone" ? 170 : 50) - gap * (rows - 1)) / rows);
  const color = { b: ["#123585", "#fff"], c: ["#f9a8d4", "#07090f"], d: ["#fbbf24", "#07090f"], e: ["#c4b5fd", "#07090f"], "": ["#1b2233", "#fff"] } as Record<string, [string, string]>;
  cards.forEach((c, i) => {
    const [x, y] = [side + (i % cols) * (w + gap), top + Math.floor(i / cols) * (h + gap)];
    const [bg, fg] = color[toneAt(c, b.areas)]!;
    g.save();
    g.beginPath();
    g.roundRect(x, y, w, h, 36);
    g.clip();
    g.fillStyle = bg;
    g.fillRect(x, y, w, h);
    const img = imgs[i];
    const ph = img ? h * 0.58 : 0;
    if (img) {
      const k = Math.max(w / img.width, ph / img.height);
      const [sw, sh] = [w / k, ph / k];
      g.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, ph);
    }
    const size = Math.max(24, Math.min(46, w / 10, h / 6));
    g.fillStyle = fg;
    g.font = `800 ${size * 0.62}px ${font}`;
    const pad = Math.min(32, h / 8);
    if (c.area) g.fillText(wrap(g, c.area.toUpperCase(), w - pad * 2, 1)[0]!, x + pad, y + ph + pad + size * 0.5);
    g.font = `800 ${size}px ${font}`;
    const room = Math.max(1, Math.floor((h - ph - pad * 2 - size * 0.7) / (size * 1.22)));
    wrap(g, c.title, w - pad * 2, room).forEach((l, n) => g.fillText(l, x + pad, y + ph + pad + size * 0.7 + size * 1.1 + n * size * 1.22));
    g.restore();
  });
}

export function BoardExport({ id }: { id: string }) {
  const res = useBoard(id);
  const [layout, setLayout] = useState<keyof typeof SIZE>("phone");
  const [flip, setFlip] = useState<Record<string, boolean>>({});
  const ref = useRef<HTMLCanvasElement>(null);
  const m = useMsg();
  const b = res.data;
  const on = (c: CardDto) => flip[c.id] ?? !c.sensitive;
  const cards = (b?.items ?? []).filter(on).slice(0, 12);
  const key = cards.map((c) => c.id).join();
  useEffect(() => {
    let old = false;
    if (b && ref.current) void draw(ref.current, b, cards, layout, () => old);
    return () => void (old = true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key stands for the chosen cards
  }, [b, key, layout]);
  if (!b) return <Page close={`${B}/${id}`} title="Save as image"><Wait error={res.error} retry={res.reload} back={B} /></Page>;
  const save = () => m.run(async () => {
    const blob = await new Promise<Blob | null>((r) => ref.current!.toBlob(r, "image/png"));
    if (!blob) throw new Error("no image");
    const file = new File([blob], `${b.title.replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase()}.png`, { type: "image/png" });
    if (navigator.canShare?.({ files: [file] }) && /Android|iPhone|iPad/i.test(navigator.userAgent)) {
      try { await navigator.share({ files: [file] }); return; } catch (e) { if ((e as Error).name === "AbortError") return; }
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    return "Image saved";
  });
  return (
    <Page close={`${B}/${id}`} eyebrow="Choose what appears" title="Save as image">
      <Named label="Layout"><Seg label="Layout" value={layout} options={[["phone", "Phone wallpaper"], ["square", "Square"]]} onChange={setLayout} /></Named>
      <canvas ref={ref} role="img" aria-label={`Preview: ${cards.map((c) => c.title).join(", ") || "no cards chosen"}`} style={{ width: layout === "phone" ? 220 : 300, maxWidth: "100%", alignSelf: "center", borderRadius: 22, border: "1px solid var(--rln)" }} />
      <Named label="Include cards">
        <Box>{b.items.map((c) => <Check key={c.id} on={on(c) && (cards.includes(c) || cards.length < 12)} set={(v) => setFlip({ ...flip, [c.id]: v })}>{c.title}{c.sensitive ? " (sensitive)" : ""}</Check>)}</Box>
      </Named>
      {b.items.length > 12 && <div className="rs-sm">An image holds up to 12 cards.</div>}
      <div className="rs-mut">Check the preview. Anyone you send the image to can see it.</div>
      {m.view}
      <Btn disabled={!cards.length || m.busy} onClick={() => void save()}>Save image</Btn>
    </Page>
  );
}
