"use client";
// People: someone's profile, a group chat's details, adding people to a
// space, and how each person is addressed in personal messages.
import { useRouter } from "next/navigation";
import { useState } from "react";
import { TITLES, firstNameOf, type BrowseSpaceDto, type CalledDto, type ConversationDetailDto, type DirectoryPersonDto, type PersonProfileDto, type SpaceDto } from "@daveup/shared";
import { api, useAction, useApi } from "@/lib/api";
import { useRealtime } from "@/lib/realtime";
import { useSession } from "@/lib/session";
import { useCalls } from "../call/CallProvider";
import { fileSize, isImage } from "../chat/kit";
import { MuteSheet, useMine } from "./Home";
import { FilePanel } from "./Lists";
import { ReportSheet } from "./MessageSheet";
import { MyPhotoSheet } from "./PhotoSheet";
import { Av, Btn, Empty, Err, Grp, Ic, Lbl, Li, Note, PURPOSE, Panel, Pick, Picks, Rad, Row, SPACE_LABEL, Sec, Set, Sheet, Skel, SpaceAv, Tabs, Tile, useClose, useConfirm, useLayers, members } from "./kit";
import { useDirect, useSeen, useSpaces } from "./live";

export function PersonPanel({ id }: { id: string }) {
  const { me } = useSession();
  const mine = me?.person.id === id;
  const p = useApi<PersonProfileDto>(`/people/${id}/profile`);
  const d = p.data;
  const { list, can } = useSpaces();
  const { features } = useRealtime();
  const { open, closeAll } = useLayers();
  const calls = useCalls();
  const direct = useDirect();
  const confirm = useConfirm();
  const seen = useSeen(id);
  // Only leaders start calls; anyone can answer.
  const callable = !!features?.calls && can.lead && !d?.blockedByMe;
  const { error, busy, run } = useAction();
  const chat = list.find((c) => c.kind === "direct" && c.otherPersonId === id);
  const call = (media: "audio" | "video") =>
    void run(async () => {
      const c = await api<ConversationDetailDto>("/conversations/direct", { method: "POST", body: { personId: id } });
      closeAll();
      calls.request(c.id, media, d!.fullName, true);
    });
  return (
    <Panel title={mine ? "Your profile" : "Profile"}>
      <Err>{error}</Err>
      {!d ? (
        p.error ? <Empty n="users" title="Profile not available">This person may have left your organization.</Empty> : <Skel />
      ) : (
        <>
          <div className="sp-hero">
            {mine ? (
              <button type="button" className="sp-edav" aria-label="Change profile photo" onClick={() => open(() => <MyPhotoSheet />)}>
                <Av id={id} name={d.fullName} s={92} dot={false} />
                <span className="cam">
                  <Ic n="camera" s={16} />
                </span>
              </button>
            ) : (
              <Av id={id} name={d.fullName} s={92} />
            )}
            <h2>{d.fullName}</h2>
            <p>{d.isAdmin ? "Administrator" : "Member"}</p>
            {seen && !mine && <p style={{ fontSize: 13, color: seen === "Online" ? "var(--ac)" : "var(--t2)", fontWeight: 600 }}>{seen}</p>}
            {d.departments.length + d.waitingFor.length > 0 && (
              <div className="sp-dept">
                {d.departments.map((x) => (
                  <span key={x} className="sp-tag" style={{ height: 30, padding: "0 12px", fontSize: 13 }}>
                    <Ic n="brief" s={13} />
                    {x}
                  </span>
                ))}
                {d.waitingFor.map((x) => (
                  <span key={x} className="sp-tag" style={{ height: 30, padding: "0 12px", fontSize: 13, opacity: 0.75 }}>
                    {x} · Pending
                  </span>
                ))}
              </div>
            )}
          </div>
          {mine ? (
            <>
              <div style={{ padding: "10px 16px" }}>
                <Btn alt onClick={() => open(() => <AddDepartment onAsked={p.reload} />)}>
                  <Ic n="plus" s={18} />
                  Add a department
                </Btn>
              </div>
              <p style={{ margin: "0 24px 20px", color: "var(--t2)", fontSize: 13, lineHeight: 1.4, textAlign: "center" }}>A department head or admin approves new departments.</p>
            </>
          ) : (
            <>
              <div className="sp-acts" style={{ gridTemplateColumns: `repeat(${1 + (callable ? 2 : 0) + (chat ? 1 : 0)},1fr)` }}>
                <button
                  type="button"
                  className="sp-act"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await direct(id);
                      closeAll();
                    })
                  }
                >
                  <Ic n="thread" s={22} />
                  Message
                </button>
                {callable && (
                  <>
                    <button type="button" className="sp-act" disabled={busy} onClick={() => call("audio")}>
                      <Ic n="phone" s={22} />
                      Voice
                    </button>
                    <button type="button" className="sp-act" disabled={busy} onClick={() => call("video")}>
                      <Ic n="video" s={22} />
                      Video
                    </button>
                  </>
                )}
                {chat && <MuteAct id={chat.id} name={firstNameOf(d.fullName)} muted={chat.muted} />}
              </div>
              {d.blockedByMe && (
                <div className="sp-banner" style={{ margin: "6px 16px" }}>
                  <Ic n="block" />
                  <span>
                    <b>You blocked this person.</b> They cannot message or call you.
                  </span>
                </div>
              )}
            </>
          )}
          {d.shared.length > 0 && (
            <>
              <Sec>{mine ? "Your spaces" : "Shared spaces"}</Sec>
              <Grp>
                {d.shared.map((s) => (
                  <Row key={s.id} href={`/messages/${s.id}`} lead={<SpaceAv id={s.id} kind={s.kind} photo={s.photoVersion} />} title={s.name} sub={`${s.kind === "cell" ? PURPOSE[s.purpose] : SPACE_LABEL[s.kind]} · ${members(s.memberCount)}`} />
                ))}
              </Grp>
            </>
          )}
          {d.files.length > 0 && (
            <>
              <Sec>Files shared</Sec>
              <Grp>
                {d.files.map((f) => (
                  <Row key={f.id} lead={<Tile soft n={isImage(f.mime) ? "image" : "file"} />} title={f.name} sub={fileSize(f.size)} onClick={() => open(() => <FilePanel f={{ ...f, uploaderName: d.fullName }} />)} />
                ))}
              </Grp>
            </>
          )}
          {d.called && !mine && (
            <Set style={{ margin: "14px 16px 0" }}>
              <Li
                icon="edit"
                title="Preferred name and title"
                sub={d.called.title || d.called.name ? [d.called.title, d.called.name || firstNameOf(d.fullName)].filter(Boolean).join(" ") : "Not set"}
                onClick={() => open(() => <NameSheet p={{ personId: id, fullName: d.fullName, ...d.called! }} onSaved={() => void p.reload()} />)}
              />
            </Set>
          )}
          {!mine && (
            <Set style={{ margin: "18px 16px 30px" }}>
              <Li
                icon="block"
                danger
                title={d.blockedByMe ? "Unblock" : "Block"}
                disabled={busy}
                onClick={() =>
                  d.blockedByMe
                    ? void run(async () => {
                        await api(`/blocks/${id}`, { method: "DELETE" });
                        await p.reload();
                      })
                    : confirm(`Block ${d.fullName}?`, "They will not be able to message or call you in direct chats. Shared spaces are not affected.", "Block", async () => {
                        await api("/blocks", { method: "POST", body: { personId: id } });
                        await p.reload();
                      })
                }
              />
              <Li icon="flag" danger title="Report" onClick={() => open(() => <ReportSheet title={`Report ${firstNameOf(d.fullName)}`} aboutId={id} targetType="person" targetId={id} />)} />
            </Set>
          )}
        </>
      )}
    </Panel>
  );
}

function MuteAct({ id, name, muted }: { id: string; name: string; muted: boolean }) {
  const { open } = useLayers();
  const mine = useMine(id);
  return (
    <button type="button" className="sp-act" onClick={() => (muted ? void mine.set({ muteHours: 0 }, { muted: false }) : open(() => <MuteSheet id={id} name={name} />))}>
      <Ic n={muted ? "bellOff" : "bell"} s={22} />
      {muted ? "Unmute" : "Mute"}
    </button>
  );
}

function AddDepartment({ onAsked }: { onAsked: () => void }) {
  const list = useApi<BrowseSpaceDto[]>("/spaces/browse");
  const close = useClose();
  const { error, busy, run } = useAction();
  const depts = list.data?.filter((s) => s.kind === "dept" && s.join !== "waiting") ?? [];
  return (
    <Sheet title="Add a department">
      <p style={{ margin: "0 4px 12px", color: "var(--t2)", fontSize: 14, lineHeight: 1.4 }}>Pick the department you serve in. The department head or an admin approves it.</p>
      <Err>{error ?? list.error?.message}</Err>
      {!list.data ? (
        !list.error && <Skel n={2} />
      ) : !depts.length ? (
        <p style={{ color: "var(--t2)", textAlign: "center", padding: 12 }}>No other departments to join.</p>
      ) : (
        <Set>
          {depts.map((s) => (
            <Li
              key={s.id}
              icon="brief"
              title={s.name}
              sub={`${members(s.memberCount)}`}
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api(`/spaces/${s.id}/join`, { method: "POST" });
                  onAsked();
                  close();
                })
              }
            />
          ))}
        </Set>
      )}
    </Sheet>
  );
}

export function GroupPanel({ c }: { c: ConversationDetailDto }) {
  const { me } = useSession();
  const { open, closeAll } = useLayers();
  const { reload } = useSpaces();
  const confirm = useConfirm();
  const router = useRouter();
  return (
    <Panel title="Group">
      <div className="sp-hero">
        <span className="sp-av s1" style={{ width: 76, height: 76 }}>
          <Ic n="users" s={34} />
        </span>
        <h2>{c.title}</h2>
        <p>{c.memberCount} people</p>
      </div>
      <p className="sp-lbl" style={{ margin: "12px 20px 8px" }}>People</p>
      <Grp>
        {c.members.map((m) => (
          <Row key={m.personId} lead={<Av id={m.personId} name={m.fullName} s={48} />} title={m.personId === me?.person.id ? "You" : m.fullName} sub={m.department} onClick={() => open(() => <PersonPanel id={m.personId} />)} />
        ))}
      </Grp>
      <div style={{ padding: "14px 16px 28px" }}>
        <Btn
          danger
          onClick={() =>
            confirm("Leave group?", "You will stop getting messages from this group.", "Leave group", async () => {
              await api(`/conversations/${c.id}/leave`, { method: "POST" });
              await reload();
              closeAll();
              router.push("/messages");
            })
          }
        >
          Leave group
        </Btn>
      </div>
    </Panel>
  );
}

export function AddPeople({ s, onAdded }: { s: SpaceDto; onAdded: () => Promise<void> }) {
  const dir = useApi<DirectoryPersonDto[]>("/people/directory");
  const close = useClose();
  const { reload } = useSpaces();
  const { error, busy, run } = useAction();
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<string[]>([]);
  const pool = (dir.data ?? []).filter((p) => !s.members.some((m) => m.personId === p.personId));
  const shown = pool.filter((p) => p.fullName.toLowerCase().includes(q.trim().toLowerCase()));
  const add = () =>
    void run(async () => {
      await api(`/spaces/${s.id}/people`, { method: "POST", body: { personIds: sel } });
      await onAdded();
      void reload();
      close();
    });
  return (
    <Panel title="Add people" right={sel.length > 0 && <Btn small disabled={busy} onClick={add}>{busy ? "Adding…" : `Add ${sel.length}`}</Btn>}>
      <Err>{error ?? dir.error?.message}</Err>
      {!dir.data ? (
        !dir.error && <Skel />
      ) : !pool.length ? (
        <Empty n="users" title="Everyone is already here">All organization members are in this {s.kind === "dept" ? "department" : "Cell"}.</Empty>
      ) : (
        <>
          <div style={{ padding: "10px 16px" }}>
            <input type="search" placeholder="Search people" aria-label="Search people" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {shown.length ? (
            <Grp>
              {shown.map((p) => (
                <Row key={p.personId} lead={<Av id={p.personId} name={p.fullName} s={48} />} title={p.fullName} sub={p.department ?? "Member"} end={<Rad on={sel.includes(p.personId)} />} onClick={() => setSel((l) => (l.includes(p.personId) ? l.filter((x) => x !== p.personId) : [...l, p.personId]))} />
              ))}
            </Grp>
          ) : (
            <Empty n="search" title="No results">Try another name.</Empty>
          )}
        </>
      )}
    </Panel>
  );
}

// ---- Names and titles ----

const isSet = (p: CalledDto) => !!(p.title || p.name);
export const calledAs = (p: Pick<CalledDto, "fullName" | "title" | "name">) => `${p.title ? `${p.title} ` : ""}${p.name || firstNameOf(p.fullName)}`;

export function NamesPanel({ s, onClose }: { s: Pick<SpaceDto, "id">; onClose?: () => void }) {
  const names = useApi<CalledDto[]>(`/spaces/${s.id}/names`);
  const { open } = useLayers();
  const close = useClose();
  const [f, setF] = useState<"all" | "miss">("all");
  const ppl = names.data ?? [];
  const set = ppl.filter(isSet).length;
  const shown = f === "miss" ? ppl.filter((p) => !isSet(p)) : ppl;
  return (
    <Panel
      title="Names and titles"
      onClose={() => {
        onClose?.();
        close();
      }}
    >
      <div style={{ padding: "6px 16px 0" }}>
        <p style={{ margin: "0 0 10px", color: "var(--t2)", fontSize: 14, lineHeight: 1.45 }}>
          Set how each person is addressed. Used when you personalize messages with {"{title_name}"} or {"{preferred_name}"}.
        </p>
        <div style={{ height: 6, borderRadius: 3, background: "var(--s2)", overflow: "hidden" }}>
          <div style={{ height: "100%", width: `${ppl.length ? Math.round((set / ppl.length) * 100) : 0}%`, background: "var(--br)" }} />
        </div>
        <p style={{ margin: "8px 0 0", fontSize: 13, color: "var(--t2)" }}>
          {set} of {ppl.length} set
        </p>
      </div>
      <Tabs items={[["all", `All · ${ppl.length}`], ["miss", `Missing · ${ppl.length - set}`]]} value={f} onChange={setF} style={{ marginTop: 8 }} />
      <Err>{names.error?.message}</Err>
      {!names.data ? (
        !names.error && <Skel />
      ) : !shown.length ? (
        <Empty n="check" title="Everyone is set">All members have a title or preferred name.</Empty>
      ) : (
        <Grp>
          {shown.map((p) => (
            <Row key={p.personId} lead={<Av id={p.personId} name={p.fullName} />} title={p.fullName} sub={isSet(p) ? `Addressed as ${calledAs(p)}` : `Not set. Uses ${firstNameOf(p.fullName)}`} end={p.title && <span className="sp-tag">{p.title}</span>} onClick={() => open(() => <NameSheet p={p} onSaved={() => void names.reload()} />)} />
          ))}
        </Grp>
      )}
      <div style={{ height: 30 }} />
    </Panel>
  );
}

export function NameSheet({ p, onSaved }: { p: CalledDto; onSaved: () => void }) {
  const close = useClose();
  const { busy, error, run } = useAction();
  const known = (t: string) => (TITLES as readonly string[]).includes(t);
  const [title, setTitle] = useState(p.title ?? "");
  const [name, setName] = useState(p.name ?? "");
  const save = (t: string, n: string) =>
    void run(async () => {
      await api(`/people/${p.personId}/names`, { method: "PUT", body: { title: t, name: n } });
      onSaved();
      close();
    });
  return (
    <Sheet title={p.fullName}>
      <div style={{ padding: "4px 4px 8px" }}>
        <p className="sp-lbl" style={{ marginTop: 0 }}>Title</p>
        <Picks>
          {["None", ...TITLES].map((t) => (
            <Pick key={t} on={t === "None" ? !title : title === t} onClick={() => setTitle(t === "None" ? "" : t)}>
              {t}
            </Pick>
          ))}
        </Picks>
        <Lbl htmlFor="nm-ti">Other title</Lbl>
        <input id="nm-ti" maxLength={20} placeholder="For example Prophet" value={known(title) ? "" : title} onChange={(e) => setTitle(e.target.value)} />
        <Lbl htmlFor="nm-pn">Preferred name</Lbl>
        <input id="nm-pn" maxLength={30} placeholder={firstNameOf(p.fullName)} value={name} onChange={(e) => setName(e.target.value)} />
        <Note style={{ margin: "6px 2px 0" }}>Leave empty to use their first name.</Note>
        <div className="sp-mv" style={{ marginTop: 14, padding: "12px 14px", borderRadius: 16, background: "var(--s1)", border: "1px solid var(--ln)" }}>
          <small style={{ color: "var(--t2)", fontSize: 12 }}>Preview</small>
          <div style={{ fontSize: 16, marginTop: 2 }}>
            Dear <b>{calledAs({ fullName: p.fullName, title: title.trim(), name: name.trim() })}</b>,
          </div>
        </div>
        <Err>{error}</Err>
        <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
          <Btn half alt disabled={busy} onClick={() => save("", "")}>Reset</Btn>
          <Btn half disabled={busy} style={{ flex: 2 }} onClick={() => save(title, name)}>{busy ? "Saving…" : "Save"}</Btn>
        </div>
      </div>
    </Sheet>
  );
}
