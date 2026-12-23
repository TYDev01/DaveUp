"use client";
import { useEffect, useState } from "react";
import { staffCan, type StaffPersonDto, type StaffRoleDto } from "@daveup/shared";
import { fmtDate, StaffScreen } from "@/components/staff/StaffShell";
import { Card, ErrorText, H1, Initials, Loading, Pill, inputClass } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { formatPhone } from "@/lib/labels";
import { useStaffGuard } from "@/lib/session";

type Roles = StaffRoleDto[] | null;

function PersonRow({ p, meId, roles, mine, busy, onRole, onReset }: { p: StaffPersonDto; meId: string; roles: Roles; mine: string[]; busy: boolean; onRole: (p: StaffPersonDto, roleId: string | null) => void; onReset: ((p: StaffPersonDto) => void) | null }) {
  const within = (perms: string[]) => perms.every((x) => mine.includes(x));
  const current = roles?.find((r) => r.id === p.staffRole?.id);
  // A role manager can only move people whose access, and only to roles whose access, they hold themselves.
  const canChange = !!roles && p.personId !== meId && !p.superAdminFromConfig && (!current || within(current.permissions));
  const options = (roles ?? []).filter((r) => within(r.permissions));
  return (
    <li className="flex flex-col gap-3 px-5 py-4 md:flex-row md:items-center">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <Initials name={p.fullName ?? p.email ?? "?"} size={40} />
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-2 text-[15px] font-bold text-ink">
            {p.fullName ?? "No name yet"}
            {p.staffRole && <Pill tone="green">{p.staffRole.name}</Pill>}
            {p.twoFactor && <Pill>Two-factor on</Pill>}
          </p>
          <p className="truncate text-[14px] text-ink-muted">
            {[p.email ? `${p.email}${p.emailVerified ? "" : " (unverified)"}` : null, p.phone ? formatPhone(p.phone) : null].filter(Boolean).join(" · ")}
          </p>
          <p className="text-[13px] text-ink-muted">
            {p.church ? `${p.church.name}${p.church.isAdmin ? " · Administrator" : ""}` : "Not in an organization"} · joined {fmtDate(p.createdAt)}
          </p>
          {onReset && p.twoFactor && p.personId !== meId && (
            <button disabled={busy} onClick={() => onReset(p)} className="mt-1 text-[13px] font-semibold text-brand hover:underline disabled:opacity-50">
              Reset two-factor sign-in
            </button>
          )}
        </div>
      </div>
      {p.personId !== meId && p.superAdminFromConfig ? (
        <span className="text-[13px] text-ink-muted">Super Admin through server settings</span>
      ) : canChange ? (
        !p.staffRole && !p.emailVerified ? (
          <span className="text-[13px] text-ink-muted">Needs a verified email to be staff</span>
        ) : (
          <select
            aria-label={`Staff role for ${p.fullName ?? p.email ?? "this person"}`}
            value={p.staffRole?.id ?? ""}
            disabled={busy}
            onChange={(e) => onRole(p, e.target.value || null)}
            className={`${inputClass} md:!w-56`}
          >
            <option value="">Not staff</option>
            {options.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        )
      ) : null}
    </li>
  );
}

export default function StaffPeople() {
  const { me, ready } = useStaffGuard("acct", "roles");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const people = useApi<StaffPersonDto[]>(ready ? `/staff/people${query ? `?q=${encodeURIComponent(query)}` : ""}` : null);
  const staff = useApi<StaffPersonDto[]>(ready ? "/staff/people?staff=1" : null);
  const canRoles = staffCan(me?.person.staff, "roles");
  const roles = useApi<StaffRoleDto[]>(ready && canRoles ? "/staff/roles" : null);
  const { busy, error, run } = useAction();

  if (!ready || !me) return <Loading />;
  const mine = me.person.staff?.permissions ?? [];
  const onRole = (p: StaffPersonDto, roleId: string | null) => {
    const role = roles.data?.find((r) => r.id === roleId);
    const who = p.fullName ?? p.email ?? "this person";
    if (!confirm(role ? `Give ${who} the ${role.name} role?` : `Remove staff access for ${who}?`)) return;
    void run(async () => {
      await api(`/staff/people/${p.personId}/role`, { method: "PUT", body: { roleId } });
      await Promise.all([people.reload(), staff.reload(), roles.reload()]);
    });
  };
  const onReset = (p: StaffPersonDto) => {
    const reason = prompt(`Only for someone locked out. ${p.fullName ?? p.email ?? "This person"} will be signed out everywhere and told by email.\n\nHow did you check who they are?`)?.trim();
    if (!reason) return;
    void run(async () => {
      await api(`/staff/people/${p.personId}/two-factor/reset`, { method: "POST", body: { reason } });
      await Promise.all([people.reload(), staff.reload()]);
    });
  };
  const rowProps = { meId: me.person.id, roles: canRoles ? (roles.data ?? null) : null, mine, busy, onRole, onReset: staffCan(me.person.staff, "acct") ? onReset : null };

  return (
    <StaffScreen>
      <H1 sub={canRoles ? "Find anyone on DaveUp, and choose who is staff and what their role lets them do." : "Find anyone on DaveUp."}>People & staff</H1>
      <ErrorText>{error}</ErrorText>

      <h2 className="mb-3 text-[18px] font-extrabold text-ink">DaveUp staff</h2>
      <Card className="mb-8 !p-0">
        {staff.loading ? (
          <Loading />
        ) : (
          <ul className="divide-y divide-surface-line">
            {(staff.data ?? []).map((p) => (
              <PersonRow key={p.personId} p={p} {...rowProps} />
            ))}
          </ul>
        )}
      </Card>

      <h2 className="mb-3 text-[18px] font-extrabold text-ink">Find a person</h2>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, email or phone" className={`${inputClass} mb-4 md:max-w-sm`} aria-label="Search people" />
      {people.loading ? (
        <Loading />
      ) : (
        <Card className="!p-0">
          {(people.data ?? []).length === 0 ? (
            <p className="p-5 text-[15px] text-ink-muted">Nobody matches.</p>
          ) : (
            <ul className="divide-y divide-surface-line">
              {people.data!.map((p) => (
                <PersonRow key={p.personId} p={p} {...rowProps} />
              ))}
            </ul>
          )}
        </Card>
      )}
      {!query && <p className="mt-2 text-[13px] text-ink-muted">Showing the newest 100 sign-ups. Search to find anyone else.</p>}
    </StaffScreen>
  );
}
