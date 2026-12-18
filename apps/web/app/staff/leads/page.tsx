"use client";
// Sales leads: "Talk to us" requests for Campus, Network or a large Pro plan,
// sent from Plan and billing. A second request from the same organization is
// added to its open lead. Staff move a lead along (New, Contacted, Won, Lost)
// and keep notes; setting the plan itself is on the organization's page.
import Link from "next/link";
import { useState } from "react";
import { LEAD_STATUS_LABEL, LEAD_STATUSES, PLAN_NAME, type LeadStatus, type SalesLeadDto } from "@daveup/shared";
import { StaffScreen, fmtDateTime } from "@/components/staff/StaffShell";
import { Button, Card, ErrorText, H1, Loading, Pill, Segmented, inputClass } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { useStaffGuard } from "@/lib/session";

type View = "open" | "won" | "lost";
const TONE: Record<LeadStatus, "green" | "amber" | "grey" | "red"> = { new: "amber", contacted: "green", won: "green", lost: "grey" };

export default function StaffLeads() {
  const { ready } = useStaffGuard("plans", "billing");
  const [view, setView] = useState<View>("open");
  const list = useApi<SalesLeadDto[]>(ready ? `/staff/leads?status=${view}` : null);
  if (!ready) return <Loading />;

  const replace = (l: SalesLeadDto) => {
    const stillShown = view === "open" ? l.status === "new" || l.status === "contacted" : l.status === view;
    const rest = (list.data ?? []).filter((x) => x.id !== l.id);
    list.setData(stillShown ? [l, ...rest] : rest);
  };

  return (
    <StaffScreen title="Sales leads">
      <H1 sub="Requests to talk about Campus, Network or a large Pro plan. A repeat request from the same organization is added to its open lead.">Sales leads</H1>
      <Segmented<View>
        value={view}
        onChange={setView}
        options={[
          { value: "open", label: "Open" },
          { value: "won", label: "Won" },
          { value: "lost", label: "Lost" },
        ]}
      />
      <ErrorText>{list.error?.message}</ErrorText>
      {list.loading ? (
        <Loading />
      ) : (list.data ?? []).length === 0 ? (
        <Card tone="soft">
          <p className="text-[15px] text-ink">{view === "open" ? "No open leads. New requests from Talk to us appear here." : `No ${view} leads yet.`}</p>
        </Card>
      ) : (
        <div className="space-y-3">
          {list.data!.map((l) => (
            <Lead key={l.id} lead={l} onChange={replace} />
          ))}
        </div>
      )}
    </StaffScreen>
  );
}

function Lead({ lead: l, onChange }: { lead: SalesLeadDto; onChange: (l: SalesLeadDto) => void }) {
  const [open, setOpen] = useState(l.status === "new");
  const [note, setNote] = useState("");
  const { busy, error, run } = useAction();
  const setStatus = (status: LeadStatus) => run(async () => onChange(await api<SalesLeadDto>(`/staff/leads/${l.id}/status`, { method: "PUT", body: { status } })));
  const addNote = () =>
    run(async () => {
      onChange(await api<SalesLeadDto>(`/staff/leads/${l.id}/notes`, { method: "POST", body: { body: note } }));
      setNote("");
    });

  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[17px] font-bold text-ink">
            <Link className="hover:underline" href={`/staff/churches/${l.churchId}`}>
              {l.churchName}
            </Link>
            {l.city ? <span className="font-normal text-ink-muted"> · {l.city}</span> : null}
          </p>
          <p className="text-[14px] text-ink">
            Asked about <strong>{PLAN_NAME[l.plan]}</strong> · now on {PLAN_NAME[l.currentPlan]}
            {l.requests > 1 ? ` · ${l.requests} requests` : ""}
          </p>
          <p className="mt-1 text-[13px] text-ink-muted">
            {[l.contactName, l.contactEmail, l.contactPhone].filter(Boolean).join(" · ") || "No contact details"} · last activity {fmtDateTime(l.updatedAt)}
          </p>
        </div>
        <Pill tone={TONE[l.status]}>{LEAD_STATUS_LABEL[l.status]}</Pill>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {LEAD_STATUSES.filter((s) => s !== l.status).map((s) => (
          <Button key={s} variant="secondary" className="!min-h-[40px] !px-3 text-[14px]" disabled={busy} onClick={() => void setStatus(s)}>
            Mark {LEAD_STATUS_LABEL[s].toLowerCase()}
          </Button>
        ))}
        <Button variant="secondary" className="!min-h-[40px] !px-3 text-[14px]" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? "Hide notes" : `Notes (${l.notes.length})`}
        </Button>
      </div>
      <ErrorText>{error}</ErrorText>

      {open && (
        <div className="mt-4 border-t border-surface-line pt-3">
          <ul className="space-y-3">
            {l.notes.map((n) => (
              <li key={n.id} className={`rounded-xl p-3 text-[14px] ${n.kind === "request" ? "bg-brand-soft" : "bg-surface"}`}>
                <p className="mb-1 text-[12px] font-semibold text-ink-muted">
                  {n.kind === "request" ? `Request${n.plan ? ` for ${PLAN_NAME[n.plan]}` : ""}` : "Staff note"}
                  {n.author ? ` · ${n.author}` : ""} · {fmtDateTime(n.createdAt)}
                  {n.phone ? ` · ${n.phone}` : ""}
                </p>
                <p className="whitespace-pre-wrap text-ink">{n.body}</p>
              </li>
            ))}
          </ul>
          <form
            className="mt-3 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void addNote();
            }}
          >
            <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="Add a note, e.g. Called, sending a quote" aria-label="Add a note" />
            <Button type="submit" className="shrink-0" disabled={busy || !note.trim()}>
              Add
            </Button>
          </form>
        </div>
      )}
    </Card>
  );
}
