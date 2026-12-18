"use client";
// Staff side of DaveUp Community. Reports (mod): remove, remove and warn, or
// dismiss. Questions waiting for DaveUp (tickets or mod). Ideas by votes, to
// set their status (ideas). What's new (ideas): post release notes.
import Link from "next/link";
import { useState } from "react";
import { staffCan, type CommunityQuestionDto, type CommunityReportDto, type IdeaDto, type ReleaseDto, type StaffPermission } from "@daveup/shared";
import { StatusPill, ago } from "@/components/community/kit";
import { QuestionRow, ReleaseCard } from "@/components/community/parts";
import { StaffScreen } from "@/components/staff/StaffShell";
import { Button, Card, ErrorText, Field, H1, Loading, Pill, Segmented, inputClass } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { useStaffGuard } from "@/lib/session";

type Tab = "reports" | "questions" | "ideas" | "new";
const TABS: { value: Tab; label: string; need: StaffPermission[] }[] = [
  { value: "reports", label: "Reports", need: ["mod"] },
  { value: "questions", label: "Questions", need: ["tickets", "mod"] },
  { value: "ideas", label: "Ideas", need: ["ideas"] },
  { value: "new", label: "What's new", need: ["ideas"] },
];

export default function StaffCommunity() {
  const { me, ready } = useStaffGuard("mod", "ideas", "tickets");
  const tabs = TABS.filter((t) => staffCan(me?.person.staff, ...t.need));
  const [tab, setTab] = useState<Tab | null>(null);
  if (!ready || !me) return <Loading />;
  const on = tab ?? tabs[0]!.value;
  return (
    <StaffScreen title="Community">
      <H1 sub="Keep DaveUp Community kind and useful. Everything here is public to people on DaveUp; private journals, prayers and chats never are.">Community</H1>
      {tabs.length > 1 && <Segmented<Tab> value={on} onChange={setTab} options={tabs} />}
      {on === "reports" && <Reports />}
      {on === "questions" && <Questions />}
      {on === "ideas" && <Ideas />}
      {on === "new" && <WhatsNew />}
    </StaffScreen>
  );
}

function Reports() {
  const list = useApi<CommunityReportDto[]>("/staff/community/reports");
  const { busy, error, run } = useAction();
  const act = (r: CommunityReportDto, action: "remove" | "warn" | "dismiss") => void run(async () => list.setData(await api<CommunityReportDto[]>(`/staff/community/reports/${r.id}`, { method: "POST", body: { action } })));
  if (list.loading) return <Loading />;
  return (
    <>
      <ErrorText>{error ?? list.error?.message}</ErrorText>
      {(list.data ?? []).length === 0 ? (
        <Card tone="soft">
          <p className="text-[15px] text-ink">No open reports. Reported Community posts appear here.</p>
        </Card>
      ) : (
        <div className="space-y-3">
          {list.data!.map((r) => (
            <Card key={r.id}>
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <Pill tone="red">{r.reason}</Pill>
                <span className="text-[13px] text-ink-muted">
                  {r.kind === "chat" ? "Chat message" : r.kind[0]!.toUpperCase() + r.kind.slice(1)} · reported by {r.reporterName} · {ago(r.createdAt)}
                </span>
                {r.removed && <Pill>Already removed</Pill>}
              </div>
              <p className="whitespace-pre-wrap break-words rounded-xl border border-surface-line px-3 py-2 text-[15px] text-ink">{r.text ?? "Deleted"}</p>
              <p className="mt-2 text-[13px] text-ink-muted">
                By {r.authorName ?? "a former member"}
                {r.authorWarnings > 0 && ` · warned ${r.authorWarnings} ${r.authorWarnings === 1 ? "time" : "times"} before`}
                {r.details && ` · "${r.details}"`}
                {r.link && (
                  <>
                    {" · "}
                    <Link href={r.link} className="font-semibold text-brand">
                      See it in Community
                    </Link>
                  </>
                )}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button className="!min-h-[40px] !w-auto !text-[14px]" disabled={busy} onClick={() => act(r, "remove")}>
                  Remove
                </Button>
                <Button variant="danger" className="!min-h-[40px] !w-auto !text-[14px]" disabled={busy || !r.authorName} onClick={() => act(r, "warn")}>
                  Remove and warn
                </Button>
                <Button variant="secondary" className="!min-h-[40px] !w-auto !text-[14px]" disabled={busy} onClick={() => act(r, "dismiss")}>
                  Dismiss
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
      <p className="mt-6 text-[13px] text-ink-muted">Remove and warn emails the author that a post was removed for breaking the rules. They are never told who reported it. One decision closes every report about the same post.</p>
    </>
  );
}

function Questions() {
  const list = useApi<CommunityQuestionDto[]>("/staff/community/questions");
  if (list.loading) return <Loading />;
  return (list.data ?? []).length === 0 ? (
    <Card tone="soft">
      <p className="text-[15px] text-ink">Every question has an answer from DaveUp or a solution.</p>
    </Card>
  ) : (
    <>
      <p className="mb-3 text-[14px] text-ink-muted">Questions with no solution and no answer from DaveUp yet, newest first. Answer as DaveUp Support, or verify a good answer from the community.</p>
      <div className="space-y-3">
        {list.data!.map((q) => (
          <QuestionRow key={q.id} q={q} />
        ))}
      </div>
    </>
  );
}

function Ideas() {
  const list = useApi<IdeaDto[]>("/community/ideas?sort=top");
  if (list.loading) return <Loading />;
  return (
    <>
      <p className="mb-3 text-[14px] text-ink-muted">Most votes first. Open an idea to change its status; the author and everyone who voted are told.</p>
      <div className="space-y-2">
        {(list.data ?? []).map((i) => (
          <Link key={i.id} href={`/community/ideas/${i.id}`} className="flex items-center gap-3 rounded-2xl border border-surface-line px-4 py-3 hover:border-brand">
            <span className="w-12 flex-none text-center text-[17px] font-extrabold text-ink">{i.votes}</span>
            <span className="min-w-0 flex-1 text-[15px] font-semibold text-ink">{i.title}</span>
            <StatusPill status={i.status} />
          </Link>
        ))}
      </div>
    </>
  );
}

function WhatsNew() {
  const list = useApi<ReleaseDto[]>("/community/releases");
  const [title, setTitle] = useState("");
  const [items, setItems] = useState({ newItems: "", improvedItems: "", fixedItems: "" });
  const { busy, error, run } = useAction();
  const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
  const count = lines(items.newItems).length + lines(items.improvedItems).length + lines(items.fixedItems).length;
  const post = () =>
    void run(async () => {
      await api("/staff/community/releases", { method: "POST", body: { title, newItems: lines(items.newItems), improvedItems: lines(items.improvedItems), fixedItems: lines(items.fixedItems) } });
      setTitle("");
      setItems({ newItems: "", improvedItems: "", fixedItems: "" });
      await list.reload();
    });
  return (
    <>
      <Card className="mb-6">
        <h2 className="mb-1 text-[18px] font-extrabold text-ink">Post What&apos;s new</h2>
        <p className="mb-4 text-[14px] text-ink-muted">One item per line. Say what people can now do, in plain words: &quot;Hosts can admit everyone waiting at once&quot;, not &quot;Waiting room refactor&quot;. It shows to everyone at once.</p>
        <Field label="Title" hint="For example: December update">
          <input className={inputClass} maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        {(
          [
            ["newItems", "New"],
            ["improvedItems", "Improved"],
            ["fixedItems", "Fixed"],
          ] as const
        ).map(([k, label]) => (
          <Field key={k} label={label}>
            <textarea className={inputClass} rows={3} value={items[k]} onChange={(e) => setItems({ ...items, [k]: e.target.value })} />
          </Field>
        ))}
        <ErrorText>{error}</ErrorText>
        <Button className="!w-auto" disabled={busy || title.trim().length < 2 || count === 0} onClick={post}>
          Post to everyone
        </Button>
      </Card>
      {list.loading ? (
        <Loading />
      ) : (
        <div className="space-y-3">
          {(list.data ?? []).map((r) => (
            <ReleaseCard
              key={r.id}
              r={r}
              action={
                <Button variant="danger" className="mt-2 !min-h-[38px] !w-auto !text-[14px]" disabled={busy} onClick={() => confirm(`Delete "${r.title}"?`) && void run(async () => (await api(`/staff/community/releases/${r.id}`, { method: "DELETE" }), await list.reload()))}>
                  Delete
                </Button>
              }
            />
          ))}
        </div>
      )}
    </>
  );
}
