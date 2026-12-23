"use client";
// Invite people by email from a list: a spreadsheet saved as CSV, or typed in.
// Each person chooses whether to join; nobody is added without agreeing.
import { useRef, useState } from "react";
import { INVITE_SKIP_TEXT, MAX_INVITE_LIST, MEMBER_INVITE_DAYS, readInviteList, type InviteListResultDto, type MemberInviteDto, type MemberInvitesDto, type ReadList } from "@daveup/shared";
import { ConsoleScreen } from "@/components/ConsoleShell";
import { fmtDate } from "@/components/console/billing";
import { Button, Card, ErrorText, H1, Loading, Pill, TopBar, inputClass } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { readText } from "@/lib/files";
import { useGuard } from "@/lib/session";

const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
const DAY = 86_400_000;

const STATE: Record<MemberInviteDto["state"], { label: string; tone: "grey" | "amber" | "red" }> = {
  sending: { label: "Sending", tone: "amber" },
  sent: { label: "Sent", tone: "grey" },
  failed: { label: "Email not delivered", tone: "red" },
  expired: { label: "Expired", tone: "grey" },
};

function template() {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["name,email,department\n"], { type: "text/csv" }));
  a.download = "daveup-invite-list.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}

export default function Invites() {
  const { ready } = useGuard("admin");
  const invites = useApi<MemberInvitesDto>(ready ? "/admin/invites" : null);
  const [typed, setTyped] = useState("");
  const [list, setList] = useState<ReadList | null>(null);
  const [plan, setPlan] = useState<InviteListResultDto | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const { busy, error, setError, run } = useAction();
  if (!ready || (invites.loading && !invites.data)) return <Loading />;

  const review = (text: string) =>
    run(async () => {
      setDone(null);
      const read = readInviteList(text);
      if (read.people.length === 0) throw new Error("No email addresses found. The list needs an email for each person.");
      if (read.people.length > MAX_INVITE_LIST) throw new Error(`This list has ${read.people.length} people. Invite at most ${MAX_INVITE_LIST} at a time.`);
      setPlan(await api<InviteListResultDto>("/admin/invites", { method: "POST", body: { people: read.people, check: true } }));
      setList(read);
    });
  const onFile = async (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (!/\.(csv|txt)$/i.test(f.name)) return setError("Save the spreadsheet as CSV first (File, Download or Save as, CSV), then upload that file.");
    await review(await readText(f));
  };
  const reset = () => {
    setList(null);
    setPlan(null);
    if (file.current) file.current.value = "";
  };
  const send = () =>
    run(async () => {
      const r = await api<InviteListResultDto>("/admin/invites", { method: "POST", body: { people: list!.people } });
      setDone(`${people(r.invited)} invited. The emails go out over the next few minutes.`);
      setTyped("");
      reset();
      await invites.reload();
    });

  return (
    <ConsoleScreen narrow>
      <TopBar back="/admin/members" title="Invite people" />
      <H1 sub="Everyone on your list gets an email. They become a member when they accept, without waiting for approval. Invite only people who expect to hear from you.">Invite people</H1>
      <ErrorText>{invites.error?.message}</ErrorText>
      {done && (
        <p role="status" className="mb-4 rounded-xl bg-ok-soft px-4 py-3 text-[15px] font-semibold text-ok">
          {done}
        </p>
      )}

      {list && plan ? (
        <Review list={list} plan={plan} busy={busy} error={error} onSend={send} onCancel={() => (setError(null), reset())} />
      ) : (
        <Card className="mb-6">
          <label className="block">
            <span className="block text-[17px] font-bold text-ink">Upload a list</span>
            <span className="block text-[15px] text-ink-muted">A spreadsheet saved as CSV, with an email column. Name and department are optional.</span>
            <input ref={file} type="file" accept=".csv,text/csv,.txt" disabled={busy} className="mt-3 block w-full text-[14px] text-ink-muted file:mr-3 file:rounded-xl file:border-0 file:bg-brand-soft file:px-4 file:py-2 file:font-bold file:text-ink" onChange={(e) => void onFile(e.target.files?.[0])} />
          </label>
          <button type="button" onClick={template} className="mt-3 text-[15px] font-semibold text-brand hover:underline">
            Download an empty template
          </button>
          <form className="mt-5 border-t border-surface-line pt-5" onSubmit={(e) => (e.preventDefault(), void review(typed))}>
            <label className="mb-2 block text-[17px] font-bold text-ink" htmlFor="invite-typed">
              Or type them in
            </label>
            <textarea id="invite-typed" className={`${inputClass} min-h-[112px] py-3`} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={"One person on each line:\nname, email, department"} />
            <div className="mt-3">
              <ErrorText>{error}</ErrorText>
              <Button type="submit" disabled={busy || !typed.includes("@")}>
                {busy ? "Checking…" : "Check the list"}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {invites.data && <Waiting data={invites.data} onChange={invites.setData} />}
    </ConsoleScreen>
  );
}

function Review({ list, plan, busy, error, onSend, onCancel }: { list: ReadList; plan: InviteListResultDto; busy: boolean; error: string | null; onSend: () => void; onCancel: () => void }) {
  const skipped = new Set(plan.skipped.map((s) => s.email));
  const going = list.people.filter((p) => !skipped.has(p.email));
  const out = [
    ...plan.skipped.map((s) => ({ key: s.email, what: s.email, why: INVITE_SKIP_TEXT[s.why] })),
    ...list.problems.map((p) => ({ key: `row${p.row}`, what: `Row ${p.row}: ${p.text}`, why: p.why })),
  ];
  return (
    <Card className="mb-6">
      <h2 className="mb-3 text-[18px] font-bold text-ink">{plan.invited > 0 ? `${people(plan.invited)} will be invited` : "Nobody new to invite"}</h2>
      {going.length > 0 && (
        <ul className="mb-4 max-h-72 divide-y divide-surface-line overflow-y-auto rounded-2xl border border-surface-line px-4">
          {going.map((p) => (
            <li key={p.email} className="py-2.5">
              <p className="[overflow-wrap:anywhere] text-[15px] font-semibold text-ink">{p.fullName ?? p.email}</p>
              <p className="[overflow-wrap:anywhere] text-[14px] text-ink-muted">{[p.fullName ? p.email : null, p.department].filter(Boolean).join(" · ") || "No name given"}</p>
            </li>
          ))}
        </ul>
      )}
      {out.length > 0 && (
        <details className="mb-4" open={going.length === 0}>
          <summary className="cursor-pointer text-[15px] font-semibold text-ink">{out.length} left out</summary>
          <ul className="mt-2 max-h-60 space-y-1.5 overflow-y-auto">
            {out.map((o) => (
              <li key={o.key} className="text-[14px] text-ink-muted">
                <span className="[overflow-wrap:anywhere] text-ink">{o.what}</span>. {o.why}.
              </li>
            ))}
          </ul>
        </details>
      )}
      {list.repeated > 0 && <p className="mb-4 text-[14px] text-ink-muted">{list.repeated === 1 ? "1 repeated email counts once." : `${list.repeated} repeated emails count once.`}</p>}
      <ErrorText>{error}</ErrorText>
      <div className="flex flex-col gap-2 md:flex-row md:gap-3">
        {plan.invited > 0 && (
          <Button disabled={busy} onClick={onSend}>
            {busy ? "Sending…" : `Invite ${people(plan.invited)}`}
          </Button>
        )}
        <Button variant="secondary" disabled={busy} onClick={onCancel}>
          {plan.invited > 0 ? "Cancel" : "Use another list"}
        </Button>
      </div>
    </Card>
  );
}

function Waiting({ data, onChange }: { data: MemberInvitesDto; onChange: (d: MemberInvitesDto) => void }) {
  const { busy, error, run } = useAction();
  const [all, setAll] = useState(false);
  const resend = (i: MemberInviteDto) => run(async () => onChange(await api<MemberInvitesDto>(`/admin/invites/${i.id}/resend`, { method: "POST" })));
  const cancel = (i: MemberInviteDto) => {
    if (!confirm(`Cancel the invitation to ${i.fullName ?? i.email}? The link in their email stops working.`)) return;
    void run(async () => onChange(await api<MemberInvitesDto>(`/admin/invites/${i.id}`, { method: "DELETE" })));
  };
  const shown = all ? data.waiting : data.waiting.slice(0, 25);
  return (
    <section>
      <h2 className="mb-1 text-[18px] font-bold text-ink">Waiting for an answer{data.waiting.length > 0 && ` (${data.waiting.length})`}</h2>
      <p className="mb-3 text-[14px] text-ink-muted">
        Invitations work for {MEMBER_INVITE_DAYS} days. You can send {data.leftToday} more today.
      </p>
      <ErrorText>{error}</ErrorText>
      {data.waiting.length === 0 ? (
        <Card tone="soft">
          <p className="text-[15px]">No invitations are waiting.</p>
        </Card>
      ) : (
        <Card className="!py-1">
          <ul className="divide-y divide-surface-line">
            {shown.map((i) => (
              <li key={i.id} className="py-3 sm:flex sm:items-center sm:gap-4">
                <div className="min-w-0 flex-1">
                  <p className="[overflow-wrap:anywhere] text-[15px] font-semibold text-ink">{i.fullName ?? i.email}</p>
                  <p className="[overflow-wrap:anywhere] text-[14px] text-ink-muted">{[i.fullName ? i.email : null, i.department, `invited ${fmtDate(i.invitedAt)}`].filter(Boolean).join(" · ")}</p>
                </div>
                <div className="mt-2 flex items-center gap-4 sm:mt-0">
                  <Pill tone={STATE[i.state].tone}>{STATE[i.state].label}</Pill>
                  {(i.state === "failed" || Date.parse(i.invitedAt) < Date.now() - DAY) && (
                    <button disabled={busy} onClick={() => void resend(i)} className="text-[14px] font-semibold text-brand hover:underline disabled:opacity-50">
                      Send again
                    </button>
                  )}
                  <button disabled={busy} onClick={() => cancel(i)} aria-label={`Cancel the invitation to ${i.fullName ?? i.email}`} className="text-[14px] font-semibold text-ink-muted hover:underline disabled:opacity-50">
                    Cancel
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {shown.length < data.waiting.length && (
            <button onClick={() => setAll(true)} className="w-full py-3 text-[15px] font-semibold text-brand hover:underline">
              Show all {data.waiting.length}
            </button>
          )}
        </Card>
      )}
    </section>
  );
}
