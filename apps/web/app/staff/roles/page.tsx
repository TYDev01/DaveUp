"use client";
// Staff roles: what each kind of DaveUp staff member can do. Built-in roles
// are fixed; custom roles can be made from any permissions you hold yourself.
// Who has which role is set on People & staff.
import { useState, type ReactNode } from "react";
import { STAFF_PERMISSION_INFO, STAFF_PERMISSIONS, type StaffPermission, type StaffRoleDto } from "@daveup/shared";
import { StaffScreen } from "@/components/staff/StaffShell";
import { Button, Card, ErrorText, Field, H1, Loading, Pill, inputClass } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { useStaffGuard } from "@/lib/session";

type Draft = { id: string | null; name: string; description: string; permissions: StaffPermission[] };

export default function StaffRoles() {
  const { me, ready } = useStaffGuard("roles");
  const roles = useApi<StaffRoleDto[]>(ready ? "/staff/roles" : null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const { busy, error, run } = useAction();
  if (!ready || !me) return <Loading />;

  const mine = me.person.staff?.permissions ?? [];
  const within = (perms: StaffPermission[]) => perms.every((p) => mine.includes(p));
  const builtIn = (roles.data ?? []).filter((r) => r.builtIn);
  const custom = (roles.data ?? []).filter((r) => !r.builtIn);

  const save = () =>
    run(async () => {
      if (!draft) return;
      const body = { name: draft.name.trim(), description: draft.description.trim(), permissions: draft.permissions };
      await api(draft.id ? `/staff/roles/${draft.id}` : "/staff/roles", { method: draft.id ? "PUT" : "POST", body });
      setDraft(null);
      await roles.reload();
    });
  const remove = (r: StaffRoleDto) => {
    if (!confirm(`Delete the ${r.name} role?`)) return;
    void run(async () => {
      await api(`/staff/roles/${r.id}`, { method: "DELETE" });
      await roles.reload();
    });
  };

  return (
    <StaffScreen title="Roles">
      <H1 sub="Each staff member has one role, and the role decides which parts of the staff console they can use. Choose who has which role on People & staff.">Staff roles</H1>
      <Card tone="soft" className="mb-6">
        <p className="text-[15px] text-ink">
          No role opens journals, prayer requests, assessment answers or chats. Those stay private to the people who wrote them, whatever the role.
        </p>
      </Card>
      <ErrorText>{error ?? roles.error?.message}</ErrorText>

      {draft ? (
        <RoleForm draft={draft} setDraft={setDraft} mine={mine} busy={busy} onSave={save} onCancel={() => setDraft(null)} />
      ) : (
        <div className="mb-6">
          <Button onClick={() => setDraft({ id: null, name: "", description: "", permissions: [] })}>Make a custom role</Button>
        </div>
      )}

      {roles.loading ? (
        <Loading />
      ) : (
        <>
          {custom.length > 0 && (
            <>
              <h2 className="mb-3 text-[18px] font-extrabold text-ink">Custom roles</h2>
              <div className="mb-8 space-y-3">
                {custom.map((r) => (
                  <RoleCard key={r.id} role={r}>
                    {within(r.permissions) && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Button variant="secondary" className="!min-h-[40px] !text-[14px]" disabled={busy} onClick={() => setDraft({ id: r.id, name: r.name, description: r.description ?? "", permissions: r.permissions })}>
                          Edit
                        </Button>
                        <Button variant="danger" className="!min-h-[40px] !text-[14px]" disabled={busy || r.people > 0} onClick={() => remove(r)}>
                          {r.people > 0 ? "In use, can't delete" : "Delete"}
                        </Button>
                      </div>
                    )}
                  </RoleCard>
                ))}
              </div>
            </>
          )}
          <h2 className="mb-3 text-[18px] font-extrabold text-ink">Built-in roles</h2>
          <div className="space-y-3">
            {builtIn.map((r) => (
              <RoleCard key={r.id} role={r} />
            ))}
          </div>
        </>
      )}
    </StaffScreen>
  );
}

function RoleCard({ role: r, children }: { role: StaffRoleDto; children?: ReactNode }) {
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[17px] font-bold text-ink">{r.name}</p>
        {r.builtIn && <Pill>Built in</Pill>}
        <span className="text-[14px] text-ink-muted">
          · {r.people} {r.people === 1 ? "person" : "people"}
        </span>
      </div>
      {r.description && <p className="mt-1 text-[14px] text-ink-muted">{r.description}</p>}
      <ul className="mt-3 flex flex-wrap gap-2">
        {r.permissions.map((p) => (
          <li key={p}>
            <Pill tone={STAFF_PERMISSION_INFO[p].built ? "green" : "grey"}>
              {STAFF_PERMISSION_INFO[p].label}
              {STAFF_PERMISSION_INFO[p].built ? "" : " (not built yet)"}
            </Pill>
          </li>
        ))}
      </ul>
      {children}
    </Card>
  );
}

function RoleForm({ draft, setDraft, mine, busy, onSave, onCancel }: { draft: Draft; setDraft: (d: Draft) => void; mine: StaffPermission[]; busy: boolean; onSave: () => void; onCancel: () => void }) {
  const toggle = (p: StaffPermission) => setDraft({ ...draft, permissions: draft.permissions.includes(p) ? draft.permissions.filter((x) => x !== p) : [...draft.permissions, p] });
  const ok = draft.name.trim().length >= 2 && draft.permissions.length > 0;
  return (
    <Card className="mb-8">
      <h2 className="mb-4 text-[18px] font-extrabold text-ink">{draft.id ? "Edit role" : "New custom role"}</h2>
      <Field label="Name">
        <input className={inputClass} value={draft.name} maxLength={60} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
      </Field>
      <Field label="What it's for" hint="Optional">
        <input className={inputClass} value={draft.description} maxLength={200} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
      </Field>
      <p className="mb-2 text-[15px] font-bold text-ink">Permissions</p>
      <p className="mb-3 text-[13px] text-ink-muted">You can only give permissions your own role has.</p>
      <ul className="mb-5 grid gap-2 md:grid-cols-2">
        {STAFF_PERMISSIONS.filter((p) => mine.includes(p)).map((p) => {
          const info = STAFF_PERMISSION_INFO[p];
          return (
            <li key={p}>
              <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-surface-line p-3">
                <input type="checkbox" className="mt-1 h-4 w-4 accent-brand" checked={draft.permissions.includes(p)} onChange={() => toggle(p)} />
                <span>
                  <span className="block text-[15px] font-semibold text-ink">
                    {info.label}
                    {info.built ? "" : <span className="font-normal text-ink-muted"> · not built yet</span>}
                  </span>
                  <span className="block text-[13px] text-ink-muted">{info.does}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || !ok} onClick={onSave}>
          {draft.id ? "Save role" : "Make role"}
        </Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </Card>
  );
}
