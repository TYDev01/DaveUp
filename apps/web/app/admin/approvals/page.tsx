"use client";
import { useState } from "react";
import { naira, type ApprovalsDto } from "@daveup/shared";
import { Button, Card, ErrorText, Eyebrow, H1, Initials, Loading, Pill } from "@/components/ui";
import { ConsoleScreen } from "@/components/ConsoleShell";
import { api, useAction, useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";
import { contactOf } from "@/lib/labels";

const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });

type Waiting = ApprovalsDto["members"][number];

/** Paid access to join: whether this person has paid. */
function Fee({ m, className }: { m: Waiting; className: string }) {
  if (!m.fee) return null;
  return (
    <div className={className}>
      <Pill tone={m.fee.paid ? "green" : "amber"}>{m.fee.paid ? `Paid ${naira(m.fee.amountKobo)}` : `Has not paid ${naira(m.fee.amountKobo)}`}</Pill>
    </div>
  );
}

export default function Approvals() {
  const { ready } = useGuard("admin");
  const approvals = useApi<ApprovalsDto>(ready ? "/admin/approvals" : null);
  const { busy, error, run } = useAction();
  const [asking, setAsking] = useState<{ m: Waiting; what: "waive" | "decline" } | null>(null);

  if (!ready || approvals.loading) return <Loading />;

  const decide = (path: string) =>
    run(async () => {
      await api(path, { method: "POST", body: {} });
      await approvals.reload();
    });

  // Two decisions about money are confirmed first: letting someone in unpaid, and declining someone who paid.
  const approve = (m: Waiting) => (m.fee && !m.fee.paid ? setAsking({ m, what: "waive" }) : void decide(`/admin/members/${m.membershipId}/approve`));
  const decline = (m: Waiting) => (m.fee?.paid ? setAsking({ m, what: "decline" }) : void decide(`/admin/members/${m.membershipId}/reject`));
  const confirmed = () =>
    run(async () => {
      const { m, what } = asking!;
      if (what === "waive") await api(`/admin/members/${m.membershipId}/waive-fee`, { method: "POST", body: {} });
      await api(`/admin/members/${m.membershipId}/${what === "waive" ? "approve" : "reject"}`, { method: "POST", body: {} });
      setAsking(null);
      await approvals.reload();
    });
  const decision = (m: Waiting) =>
    asking?.m.membershipId === m.membershipId ? (
      <div className="mt-2 rounded-2xl border border-surface-line bg-surface p-4 md:mt-0">
        <p className="text-[14px] text-ink">
          {asking.what === "waive"
            ? `${m.fullName ?? "This person"} has not paid the ${naira(m.fee!.amountKobo)} fee. Let them in without paying?`
            : `${m.fullName ?? "This person"} paid ${naira(m.fee!.amountKobo)} to your account. Declining does not send it back: that is yours to do.`}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant={asking.what === "waive" ? "primary" : "danger"} disabled={busy} onClick={() => void confirmed()}>
            {asking.what === "waive" ? "Waive the fee and approve" : "Decline"}
          </Button>
          <Button variant="secondary" disabled={busy} onClick={() => setAsking(null)}>Cancel</Button>
        </div>
      </div>
    ) : (
      <Decision disabled={busy} onApprove={() => approve(m)} onDecline={() => decline(m)} />
    );

  const a = approvals.data;
  const members = a?.members ?? [];
  const disciplers = a?.disciplerRequests ?? [];
  const waiting = members.length + disciplers.length;

  return (
    <ConsoleScreen>
      <H1 sub="New members and discipler requests waiting for you. Every decision is logged.">Approvals</H1>
      <ErrorText>{error ?? approvals.error?.message}</ErrorText>

      {waiting === 0 && (
        <Card>
          <p className="text-[15px] text-ink-muted">Nothing is waiting for you.</p>
        </Card>
      )}

      {disciplers.length > 0 && (
        <Section title={`Discipler requests (${disciplers.length})`}>
          <Table head={["Discipler request", "Department", "Asked", "Decision"]}>
            {disciplers.map((d) => (
              <tr key={d.id}>
                <Td>
                  <Person name={d.fullName ?? "Member"} />
                </Td>
                <Td muted>{d.department ?? "No department"}</Td>
                <Td muted>{shortDate(d.requestedAt)}</Td>
                <Td>
                  <Decision disabled={busy} onApprove={() => decide(`/admin/discipler-status/${d.id}/approve`)} onDecline={() => decide(`/admin/discipler-status/${d.id}/reject`)} />
                </Td>
              </tr>
            ))}
          </Table>
          <MobileList>
            {disciplers.map((d) => (
              <div key={d.id} className="py-3">
                <p className="text-[16px] font-bold text-ink">{d.fullName ?? "Member"}</p>
                <p className="text-[14px] text-ink-muted">
                  {d.department ?? "No department"} · asked {shortDate(d.requestedAt)}
                </p>
                <Decision disabled={busy} onApprove={() => decide(`/admin/discipler-status/${d.id}/approve`)} onDecline={() => decide(`/admin/discipler-status/${d.id}/reject`)} />
              </div>
            ))}
          </MobileList>
        </Section>
      )}

      {members.length > 0 && (
        <Section title={`New members (${members.length})`}>
          <Table head={["New member", "Contact", "Department", "Decision"]}>
            {members.map((m) => (
              <tr key={m.membershipId}>
                <Td>
                  <Person name={m.fullName ?? "No name yet"} />
                  <Fee m={m} className="ml-12 mt-1" />
                </Td>
                <Td muted>{contactOf(m)}</Td>
                <Td muted>{m.department ?? "None"}</Td>
                <Td>
                  {decision(m)}
                </Td>
              </tr>
            ))}
          </Table>
          <MobileList>
            {members.map((m) => (
              <div key={m.membershipId} className="py-3">
                <p className="text-[16px] font-bold text-ink">{m.fullName ?? "No name yet"}</p>
                <Fee m={m} className="my-1" />
                <p className="text-[14px] text-ink-muted">
                  {contactOf(m)}
                  {m.department ? ` · ${m.department}` : ""}
                </p>
                {decision(m)}
              </div>
            ))}
          </MobileList>
        </Section>
      )}

      {waiting > 0 && <p className="mt-2 text-[14px] text-ink-muted">Every decision is logged.</p>}
    </ConsoleScreen>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="mb-4 md:overflow-hidden md:p-0">
      <Eyebrow className="mb-2 md:hidden">{title}</Eyebrow>
      {children}
    </Card>
  );
}

function Table({ head, children }: { head: string[]; children: React.ReactNode }) {
  return (
    <table className="hidden w-full text-left md:table">
      <thead>
        <tr className="border-b border-surface-line text-[12px] font-bold uppercase tracking-wider text-ink-muted">
          {head.map((h, i) => (
            <th key={h} className={`px-5 py-3 ${i === head.length - 1 ? "w-[220px]" : ""}`}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-surface-line">{children}</tbody>
    </table>
  );
}

function Td({ children, muted }: { children: React.ReactNode; muted?: boolean }) {
  return <td className={`px-5 py-3.5 text-[15px] ${muted ? "text-ink-muted" : "text-ink"}`}>{children}</td>;
}

function MobileList({ children }: { children: React.ReactNode }) {
  return <div className="divide-y divide-surface-line md:hidden">{children}</div>;
}

function Person({ name }: { name: string }) {
  return (
    <span className="flex items-center gap-3">
      <Initials name={name} size={36} />
      <span className="font-semibold">{name}</span>
    </span>
  );
}

function Decision({ onApprove, onDecline, disabled }: { onApprove: () => void; onDecline: () => void; disabled?: boolean }) {
  const base = "min-h-[44px] flex-1 rounded-xl px-4 text-[15px] font-bold disabled:opacity-50 md:min-h-[38px] md:flex-none md:text-[14px]";
  return (
    <div className="mt-2 flex gap-2 md:mt-0">
      <button disabled={disabled} onClick={onApprove} className={`${base} bg-brand text-on-brand hover:bg-brand-dark`}>
        Approve
      </button>
      <button disabled={disabled} onClick={onDecline} className={`${base} glass-card text-ink hover:bg-surface`}>
        Decline
      </button>
    </div>
  );
}
