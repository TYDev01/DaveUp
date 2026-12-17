"use client";
// Starting a Cell or a department, and joining one with a code.
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { DirectoryPersonDto, SpaceDto } from "@daveup/shared";
import { api, useAction, useApi } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Av, Btn, Choice, Err, Grp, Lbl, Note, PURPOSE, Panel, Rad, Row, Set, Sheet, Skel, Tabs, useClose, useLayers } from "./kit";
import { useSpaces } from "./live";

function useMade() {
  const { reload } = useSpaces();
  const { closeAll } = useLayers();
  const router = useRouter();
  return async (id: string) => {
    await reload();
    closeAll();
    router.push(`/messages/${id}`);
  };
}
const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

export function CreateCell() {
  const made = useMade();
  const { busy, error, run } = useAction();
  const [purpose, setPurpose] = useState<"fellowship" | "project">("fellowship");
  const [visibility, setVis] = useState<"private" | "org">("private");
  const [name, setName] = useState("");
  const [description, setDesc] = useState("");
  const [endsOn, setEnds] = useState("");
  const project = purpose === "project";
  return (
    <Panel title="Create a Cell">
      <div className="sp-fm" style={{ padding: "4px 16px 24px" }}>
        <p className="sp-lbl">Type</p>
        <Tabs items={[["fellowship", PURPOSE.fellowship], ["project", PURPOSE.project]]} value={purpose} onChange={setPurpose} style={{ margin: 0 }} />
        <Note style={{ margin: "8px 4px 0" }}>{project ? "A focused team for a project, with an optional end date." : "A regular group that meets together, like a house fellowship."}</Note>
        <Lbl htmlFor="sp-nn">Name</Lbl>
        <input id="sp-nn" maxLength={40} placeholder={project ? "e.g. Campus launch" : "e.g. London new"} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
        <Lbl htmlFor="sp-nd">Description</Lbl>
        <input id="sp-nd" maxLength={90} placeholder="What is this Cell for?" value={description} onChange={(e) => setDesc(e.target.value)} />
        <p className="sp-lbl">Privacy</p>
        <Set>
          <Choice title="Private" sub="Only people you add can find it" on={visibility === "private"} onPick={() => setVis("private")} />
          <Choice title="Visible to organization" sub="Members of your organization can find and join" on={visibility === "org"} onPick={() => setVis("org")} />
        </Set>
        {project && (
          <>
            <Lbl htmlFor="sp-ne">Ends on (optional)</Lbl>
            <input id="sp-ne" type="date" min={today()} value={endsOn} onChange={(e) => setEnds(e.target.value)} />
          </>
        )}
        <div style={{ height: 18 }} />
        <Err>{error}</Err>
        <Btn disabled={busy || name.trim().length < 2} onClick={() => void run(async () => made((await api<SpaceDto>("/spaces", { method: "POST", body: { kind: "cell", name, description, purpose, visibility, endsOn: project && endsOn ? endsOn : null } })).id))}>
          {busy ? "Creating…" : "Create Cell"}
        </Btn>
      </div>
    </Panel>
  );
}

export function CreateDepartment() {
  const made = useMade();
  const { me } = useSession();
  const dir = useApi<DirectoryPersonDto[]>("/people/directory");
  const { busy, error, run } = useAction();
  const [name, setName] = useState("");
  const [description, setDesc] = useState("");
  const [headId, setHead] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const people = (dir.data ?? []).filter((p) => p.personId !== me?.person.id && p.fullName.toLowerCase().includes(q.trim().toLowerCase()));
  // The chosen head stays in sight while the list is searched.
  const shown = [...people.filter((p) => p.personId === headId), ...people.filter((p) => p.personId !== headId)].slice(0, 8);
  return (
    <Panel title="Create a department">
      <div className="sp-fm" style={{ padding: "4px 16px 24px" }}>
        <Lbl htmlFor="sp-dn">Name</Lbl>
        <input id="sp-dn" maxLength={40} placeholder="e.g. Ushers" autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
        <Lbl htmlFor="sp-dd">Description</Lbl>
        <input id="sp-dd" maxLength={90} placeholder="What does this department do?" value={description} onChange={(e) => setDesc(e.target.value)} />
        <p className="sp-lbl">Department head</p>
        {(dir.data?.length ?? 0) > 8 && <input type="search" placeholder="Search people" aria-label="Search people" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginBottom: 10 }} />}
        {!dir.data ? (
          <Skel n={2} />
        ) : !shown.length ? (
          <Note style={{ margin: "0 4px" }}>{q ? "Nobody by that name." : "Nobody else has joined yet. You will lead it until you choose a head."}</Note>
        ) : (
          <Grp style={{ margin: 0 }}>
            {shown.map((p) => (
              <Row key={p.personId} lead={<Av id={p.personId} name={p.fullName} />} title={p.fullName} end={<Rad on={headId === p.personId} />} onClick={() => setHead(headId === p.personId ? null : p.personId)} />
            ))}
          </Grp>
        )}
        <Note style={{ margin: "10px 4px 0" }}>The head approves people who pick this department. Admins can also assign members directly.</Note>
        <div style={{ height: 18 }} />
        <Err>{error ?? dir.error?.message}</Err>
        <Btn disabled={busy || name.trim().length < 2} onClick={() => void run(async () => made((await api<SpaceDto>("/spaces", { method: "POST", body: { kind: "dept", name, description, visibility: "org", headId } })).id))}>
          {busy ? "Creating…" : "Create department"}
        </Btn>
      </div>
    </Panel>
  );
}

export function JoinCode() {
  const made = useMade();
  const close = useClose();
  const { busy, error, run } = useAction();
  const [code, setCode] = useState("");
  return (
    <Sheet title="Join with a code">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => made((await api<{ id: string }>("/spaces/join-code", { method: "POST", body: { code } })).id));
        }}
      >
        <Lbl htmlFor="sp-code" first>Invite code</Lbl>
        <input id="sp-code" placeholder="From the leader of a Cell" autoComplete="off" autoCapitalize="characters" maxLength={20} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
        <Note style={{ margin: "8px 4px 0" }}>Leaders find it under Space details, Settings.</Note>
        <div style={{ height: 16 }} />
        <Err>{error}</Err>
        <Btn type="submit" disabled={busy || code.trim().length < 4}>{busy ? "Joining…" : "Join"}</Btn>
        <div style={{ height: 10 }} />
        <Btn alt onClick={close}>Cancel</Btn>
      </form>
    </Sheet>
  );
}
