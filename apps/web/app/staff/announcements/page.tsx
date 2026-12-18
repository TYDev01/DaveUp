"use client";
// Announcements from DaveUp (V3 prototype "Broadcast"). Staff with `draft`
// write one; a second staff member with `approve` publishes it or sends it
// back. Nobody approves their own. Live and scheduled ones can be unpublished
// at any time.
import { useEffect, useState } from "react";
import {
  ANNOUNCEMENT_LEVEL_LABEL,
  ANNOUNCEMENT_LEVELS,
  ANNOUNCEMENT_PLANS,
  ANNOUNCEMENT_ROLE_LABEL,
  ANNOUNCEMENT_ROLES,
  ANNOUNCEMENT_STATE_LABEL,
  PLAN_NAME,
  staffCan,
  type AnnouncementAudience,
  type AnnouncementDraft,
  type AnnouncementLevel,
  type StaffAnnouncementDto,
} from "@daveup/shared";
import { UpdateCard } from "@/components/announcements/UpdateCard";
import { StaffScreen, fmtDateTime } from "@/components/staff/StaffShell";
import { Button, Card, ErrorText, Field, H1, Loading, Pill, inputClass } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { useStaffGuard } from "@/lib/session";

type Form = Omit<AnnouncementDraft, "startsAt"> & { id: string | null; when: "now" | "later"; at: string; orgName: string };
type Org = { id: string; name: string; city: string };

const blank = (): Form => ({ id: null, title: "", body: "", level: "info", onHome: true, onList: true, audience: { kind: "all" }, when: "now", at: "", expiresDays: 7, orgName: "" });
/** A Date as the value of a datetime-local input, in local time. */
const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export default function StaffAnnouncements() {
  const { me, ready } = useStaffGuard("draft", "approve");
  const list = useApi<StaffAnnouncementDto[]>(ready ? "/staff/announcements" : null);
  const [form, setForm] = useState<Form | null>(null);
  const { busy, error, run } = useAction();
  if (!ready || !me) return <Loading />;

  const staff = me.person.staff;
  const canDraft = staffCan(staff, "draft");
  const canApprove = staffCan(staff, "approve");
  const all = list.data ?? [];
  const pending = all.filter((a) => a.state === "pending");
  const sentBack = all.filter((a) => a.state === "sent_back");
  const out = all.filter((a) => a.state === "live" || a.state === "scheduled");
  const past = all.filter((a) => a.state === "expired" || a.state === "unpublished");

  const act = (fn: () => Promise<unknown>) => run(async () => {
    await fn();
    await list.reload();
  });
  const edit = (a: StaffAnnouncementDto) =>
    setForm({
      id: a.id,
      title: a.title,
      body: a.body,
      level: a.level,
      onHome: a.onHome,
      onList: a.onList,
      audience: a.audience,
      when: new Date(a.startsAt).getTime() > Date.now() + 60_000 ? "later" : "now",
      at: localInput(new Date(a.startsAt)),
      expiresDays: a.expiresDays as Form["expiresDays"],
      orgName: a.audience.kind === "org" ? a.audienceLabel : "",
    });

  const section = (title: string, items: StaffAnnouncementDto[], empty?: string) =>
    (items.length > 0 || empty) && (
      <>
        <h2 className="mb-3 mt-8 text-[18px] font-extrabold text-ink">{title}</h2>
        {items.length === 0 ? (
          <p className="text-[15px] text-ink-muted">{empty}</p>
        ) : (
          <div className="space-y-3">
            {items.map((a) => (
              <Item key={a.id} a={a} meId={me.person.id} canApprove={canApprove} canDraft={canDraft} busy={busy} onEdit={() => edit(a)} act={act} />
            ))}
          </div>
        )}
      </>
    );

  return (
    <StaffScreen title="Announcements">
      <H1 sub="Updates from DaveUp to the people who use it: a card on Home, the Announcements page, or both. Every announcement needs a second staff member to approve it.">Announcements</H1>
      <ErrorText>{error ?? list.error?.message}</ErrorText>

      {form ? (
        <Composer form={form} setForm={setForm} busy={busy} onCancel={() => setForm(null)} onSaved={() => (setForm(null), void list.reload())} />
      ) : canDraft ? (
        <Button onClick={() => setForm(blank())}>New announcement</Button>
      ) : (
        <Card tone="soft">
          <p className="text-[15px] text-ink">Your role approves announcements that other staff write. It doesn&apos;t write them.</p>
        </Card>
      )}

      {list.loading ? (
        <Loading />
      ) : (
        <>
          {section("Waiting for approval", pending, "Nothing is waiting.")}
          {section("Sent back", sentBack)}
          {section("Live and scheduled", out, "Nothing is live.")}
          {section("Past", past.slice(0, 30))}
        </>
      )}
      <p className="mt-8 text-[13px] text-ink-muted">Critical notices always show on Home, can&apos;t be closed until people press Got it, and send a push alert when they go live. Info and Important send no alert.</p>
    </StaffScreen>
  );
}

function Item({ a, meId, canApprove, canDraft, busy, onEdit, act }: { a: StaffAnnouncementDto; meId: string; canApprove: boolean; canDraft: boolean; busy: boolean; onEdit: () => void; act: (fn: () => Promise<unknown>) => void }) {
  const mine = a.author?.id === meId;
  const [note, setNote] = useState<string | null>(null);
  const post = (path: string, body: unknown = {}) => act(() => api(`/staff/announcements/${a.id}/${path}`, { method: "POST", body }));
  const where = [a.onHome && "Home", a.onList && "Announcements page"].filter(Boolean).join(" and ");
  const live = a.state === "live" || a.state === "scheduled";
  const small = "!min-h-[40px] !w-auto !text-[14px]";
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Pill tone={a.state === "live" ? "green" : a.state === "pending" || a.state === "sent_back" ? "amber" : "grey"}>{ANNOUNCEMENT_STATE_LABEL[a.state]}</Pill>
        <span className="text-[13px] text-ink-muted">
          {a.audienceLabel} · {where}
        </span>
      </div>
      <UpdateCard a={a} showLevel />
      <p className="mt-3 text-[13px] text-ink-muted">
        Written by {a.author ? (mine ? "you" : a.author.name) : "a former staff member"} on {fmtDateTime(a.createdAt)}
        {a.decidedBy && a.state !== "pending" && ` · ${a.state === "sent_back" ? "sent back" : a.state === "unpublished" ? "unpublished" : "approved"} by ${a.decidedBy.id === meId ? "you" : a.decidedBy.name}`}
        {a.state === "scheduled" && ` · goes out ${fmtDateTime(a.startsAt)}`}
        {(a.state === "live" || a.state === "scheduled") && ` · ends ${fmtDateTime(a.expiresAt)}`}
        {a.state === "pending" && new Date(a.startsAt).getTime() > Date.now() && ` · to go out ${fmtDateTime(a.startsAt)}`}
      </p>
      {(a.state === "live" || a.state === "expired" || a.state === "unpublished") && (a.onHome || a.level === "critical") && (
        <p className="text-[13px] text-ink-muted">{a.level === "critical" ? `${a.acknowledged} pressed Got it` : `${a.dismissed} closed the Home card`}</p>
      )}
      {a.reviewNote && <p className="mt-2 rounded-xl bg-warn-soft px-3 py-2 text-[14px] text-warn">Note: {a.reviewNote}</p>}

      <div className="mt-3 flex flex-wrap gap-2">
        {a.state === "pending" && canApprove && !mine && note === null && (
          <>
            <Button className={small} disabled={busy} onClick={() => post("approve")}>
              Approve and publish
            </Button>
            <Button variant="secondary" className={small} disabled={busy} onClick={() => setNote("")}>
              Send back
            </Button>
          </>
        )}
        {a.state === "pending" && mine && <p className="text-[13px] text-ink-muted">You wrote this, so another staff member must approve it.</p>}
        {a.state === "pending" && !mine && !canApprove && <p className="text-[13px] text-ink-muted">Waiting for someone who approves announcements.</p>}
        {(a.state === "pending" || a.state === "sent_back") && mine && canDraft && (
          <>
            <Button variant="secondary" className={small} disabled={busy} onClick={onEdit}>
              Edit
            </Button>
            <Button variant="danger" className={small} disabled={busy} onClick={() => confirm("Withdraw this announcement? It is deleted.") && act(() => api(`/staff/announcements/${a.id}`, { method: "DELETE" }))}>
              Withdraw
            </Button>
          </>
        )}
        {live && (
          <Button variant="danger" className={small} disabled={busy} onClick={() => confirm("Unpublish? It disappears for everyone at once.") && post("unpublish")}>
            Unpublish
          </Button>
        )}
      </div>
      {note !== null && (
        <div className="mt-3">
          <Field label="What should change?" hint="The writer sees this note.">
            <textarea className={inputClass} rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <div className="flex gap-2">
            <Button className={small} disabled={busy} onClick={() => post("send-back", note.trim() ? { note: note.trim() } : {})}>
              Send back
            </Button>
            <Button variant="secondary" className={small} onClick={() => setNote(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}

function Chips<T extends string | number>({ value, options, onChange, label }: { value: T | null; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="mb-4 flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`min-h-[40px] rounded-full border px-4 text-[14px] font-semibold ${value === o.value ? "border-brand bg-brand-soft text-brand" : "border-surface-line text-ink hover:border-brand"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function Composer({ form, setForm, busy: outerBusy, onCancel, onSaved }: { form: Form; setForm: (f: Form) => void; busy: boolean; onCancel: () => void; onSaved: () => void }) {
  const f = form;
  const set = (p: Partial<Form>) => setForm({ ...f, ...p });
  const { busy, error, run } = useAction();
  const [q, setQ] = useState("");
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [reach, setReach] = useState<number | null>(null);
  const a = f.audience;
  const complete = a.kind === "all" || (a.kind === "org" ? !!a.churchId : true);

  // Organizations to choose from.
  useEffect(() => {
    if (a.kind !== "org") return;
    const t = setTimeout(() => void api<Org[]>(`/staff/announcements/organizations${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`).then(setOrgs).catch(() => setOrgs([])), 250);
    return () => clearTimeout(t);
  }, [a.kind, q]);
  // How many people it reaches today.
  const key = JSON.stringify(a);
  useEffect(() => {
    setReach(null);
    if (!complete) return;
    let live = true;
    void api<{ people: number }>("/staff/announcements/reach", { method: "POST", body: a })
      .then((r) => live && setReach(r.people))
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, complete]);

  const critical = f.level === "critical";
  const ok = f.title.trim().length >= 4 && f.body.trim().length >= 8 && complete && (f.onHome || f.onList || critical) && (f.when === "now" || !!f.at);
  const submit = () =>
    run(async () => {
      if (f.when === "later" && new Date(f.at).getTime() < Date.now()) throw new Error("Pick a time in the future");
      const body: AnnouncementDraft = {
        title: f.title.trim(),
        body: f.body.trim(),
        level: f.level,
        onHome: critical ? true : f.onHome,
        onList: f.onList,
        audience: f.audience,
        startsAt: f.when === "later" ? new Date(f.at).toISOString() : null,
        expiresDays: f.expiresDays,
      };
      await api(f.id ? `/staff/announcements/${f.id}` : "/staff/announcements", { method: f.id ? "PUT" : "POST", body });
      onSaved();
    });

  const audience = (kind: AnnouncementAudience["kind"]) => {
    if (kind === a.kind) return;
    set({ audience: kind === "all" ? { kind } : kind === "role" ? { kind, role: "leaders" } : kind === "plan" ? { kind, plan: "pro" } : ({ kind, churchId: "" } as AnnouncementAudience), orgName: "" });
  };

  return (
    <Card>
      <h2 className="mb-4 text-[18px] font-extrabold text-ink">{f.id ? "Change announcement" : "New announcement"}</h2>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div>
          <Field label="Title" hint={`${f.title.length}/60`}>
            <input className={inputClass} maxLength={60} placeholder="Short and clear" value={f.title} onChange={(e) => set({ title: e.target.value })} />
          </Field>
          <Field label="Message" hint={`${f.body.length}/200`}>
            <textarea className={inputClass} rows={3} maxLength={200} placeholder="What should people know?" value={f.body} onChange={(e) => set({ body: e.target.value })} />
          </Field>

          <p className="mb-1.5 text-[14px] font-semibold text-ink">Type</p>
          <Chips<AnnouncementLevel> label="Type" value={f.level} onChange={(level) => set({ level, ...(level === "critical" ? { onHome: true } : {}) })} options={ANNOUNCEMENT_LEVELS.map((l) => ({ value: l, label: ANNOUNCEMENT_LEVEL_LABEL[l] }))} />
          {critical && <p className="-mt-2 mb-4 text-[13px] text-ink-muted">Critical notices also send a push alert and must be acknowledged with Got it.</p>}

          <p className="mb-1.5 text-[14px] font-semibold text-ink">Show in</p>
          <div className="mb-4 space-y-2">
            {(
              [
                ["onHome", "Card on Home", critical],
                ["onList", "Announcements page", false],
              ] as const
            ).map(([k, label, locked]) => (
              <label key={k} className="flex items-center gap-3 text-[15px] text-ink">
                <input type="checkbox" className="h-4 w-4 accent-brand" checked={k === "onHome" ? f.onHome || critical : f.onList} disabled={locked} onChange={(e) => set({ [k]: e.target.checked })} />
                {label}
                {locked && <span className="text-[13px] text-ink-muted">(always, for Critical)</span>}
              </label>
            ))}
          </div>

          <p className="mb-1.5 text-[14px] font-semibold text-ink">Audience</p>
          <Chips
            label="Audience"
            value={a.kind}
            onChange={audience}
            options={[
              { value: "all", label: "Everyone" },
              { value: "org", label: "Organization" },
              { value: "role", label: "Role" },
              { value: "plan", label: "Plan" },
            ]}
          />
          {a.kind === "role" && <Chips label="Role" value={a.role} onChange={(role) => set({ audience: { kind: "role", role } })} options={ANNOUNCEMENT_ROLES.map((r) => ({ value: r, label: ANNOUNCEMENT_ROLE_LABEL[r] }))} />}
          {a.kind === "plan" && <Chips label="Plan" value={a.plan} onChange={(plan) => set({ audience: { kind: "plan", plan } })} options={ANNOUNCEMENT_PLANS.map((p) => ({ value: p, label: PLAN_NAME[p] }))} />}
          {a.kind === "org" && (
            <div className="mb-4">
              {a.churchId ? (
                <p className="flex flex-wrap items-center gap-2 text-[15px] text-ink">
                  <b>{f.orgName}</b>
                  <button type="button" className="text-[14px] font-semibold text-brand" onClick={() => set({ audience: { kind: "org", churchId: "" }, orgName: "" })}>
                    Change
                  </button>
                </p>
              ) : (
                <>
                  <input className={`${inputClass} mb-2`} placeholder="Search organizations" aria-label="Search organizations" value={q} onChange={(e) => setQ(e.target.value)} />
                  <ul className="max-h-56 divide-y divide-surface-line overflow-y-auto rounded-2xl border border-surface-line">
                    {orgs.map((o) => (
                      <li key={o.id}>
                        <button type="button" className="w-full px-4 py-2.5 text-left text-[15px] text-ink hover:bg-surface" onClick={() => set({ audience: { kind: "org", churchId: o.id }, orgName: o.name })}>
                          {o.name} <span className="text-ink-muted">· {o.city}</span>
                        </button>
                      </li>
                    ))}
                    {orgs.length === 0 && <li className="px-4 py-2.5 text-[14px] text-ink-muted">No organizations match.</li>}
                  </ul>
                </>
              )}
            </div>
          )}
          <p className="-mt-2 mb-4 text-[14px] text-ink">
            <b>Reach:</b> {!complete ? "Choose one above" : reach === null ? "Counting…" : `${reach} ${reach === 1 ? "person" : "people"} today${a.kind === "all" ? ", including people in no organization" : ""}`}
          </p>

          <p className="mb-1.5 text-[14px] font-semibold text-ink">When</p>
          <Chips
            label="When"
            value={f.when}
            onChange={(when) => set({ when, at: when === "later" && !f.at ? localInput(new Date(Date.now() + 86_400_000)) : f.at })}
            options={[
              { value: "now", label: "As soon as approved" },
              { value: "later", label: "Schedule" },
            ]}
          />
          {f.when === "later" && <input type="datetime-local" aria-label="Send at" className={`${inputClass} -mt-2 mb-4 md:max-w-xs`} value={f.at} onChange={(e) => set({ at: e.target.value })} />}

          <p className="mb-1.5 text-[14px] font-semibold text-ink">Ends after</p>
          <Chips<1 | 7 | 30>
            label="Ends after"
            value={f.expiresDays}
            onChange={(expiresDays) => set({ expiresDays })}
            options={[
              { value: 1, label: "1 day" },
              { value: 7, label: "7 days" },
              { value: 30, label: "30 days" },
            ]}
          />
        </div>

        <div>
          <p className="mb-1.5 text-[14px] font-semibold text-ink">Preview</p>
          <UpdateCard a={{ title: f.title.trim() || "Your title", body: f.body.trim() || "Your message appears here.", level: f.level }} onClose={() => undefined} />
          <p className="mt-3 text-[13px] text-ink-muted">A second staff member must approve this before it goes out.</p>
        </div>
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="mt-2 flex flex-wrap gap-2">
        <Button disabled={busy || outerBusy || !ok} onClick={() => void submit()}>
          {f.id ? "Save and submit again" : "Submit for approval"}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </Card>
  );
}
