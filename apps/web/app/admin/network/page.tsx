"use client";
// Network dashboard (V3 prototype, Release 36). For the owner organization's
// administrators: the shared seat pool, every organization with its seats,
// leaders in use and member totals, moving seats, invitations, leave requests
// and recent changes. Counts only: never anyone's private content.
// A branch's administrators see their part of it here and under Plan and billing.
import { useState } from "react";
import {
  NETWORK_INVITE_DAYS,
  NETWORK_MIN_LEADERS,
  NETWORK_MIN_ORGS,
  type NetworkDto,
  type NetworkInviteCreatedDto,
  type NetworkOrgDto,
  type NetworkOwnerDto,
} from "@daveup/shared";
import { ConsoleScreen } from "@/components/ConsoleShell";
import { fmtDate } from "@/components/console/billing";
import { NetworkBranchCard } from "@/components/console/network";
import { NetworkReport } from "@/components/console/reports";
import {
  Button,
  Card,
  ErrorText,
  Eyebrow,
  Field,
  H1,
  LinkButton,
  Loading,
  Pill,
  inputClass,
} from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

export default function NetworkPage() {
  const { ready } = useGuard("admin");
  const net = useApi<NetworkDto>(ready ? "/network" : null);
  if (!ready || net.loading) return <Loading />;
  const n = net.data;
  return (
    <ConsoleScreen>
      {!n ? (
        <>
          <H1>Network</H1>
          <ErrorText>{net.error?.message}</ErrorText>
        </>
      ) : n.role === "owner" ? (
        <Owner n={n} set={net.setData} />
      ) : n.role === "branch" ? (
        <>
          <H1 sub="Your organization is part of a network. It keeps its own members, spaces, join code and administrators.">
            Network
          </H1>
          <NetworkBranchCard n={n} onChange={net.setData} />
        </>
      ) : (
        <>
          <H1>Network</H1>
          <Card tone="soft">
            <p className="text-[15px] text-ink">
              Your organization is not part of a network. The Network plan puts
              several organizations under one owner with one pool of leader
              seats, from {NETWORK_MIN_LEADERS} leaders across at least{" "}
              {NETWORK_MIN_ORGS} organizations.
            </p>
            <div className="mt-3">
              <LinkButton
                href="/admin/billing/talk?plan=network"
                variant="secondary"
              >
                Talk to us about Network
              </LinkButton>
            </div>
          </Card>
        </>
      )}
    </ConsoleScreen>
  );
}

function Owner({
  n,
  set,
}: {
  n: NetworkOwnerDto;
  set: (d: NetworkDto) => void;
}) {
  const { busy, error, run } = useAction();
  const act = (
    path: string,
    method: "POST" | "PUT" | "DELETE" = "POST",
    body?: unknown,
  ) =>
    run(async () => {
      set(await api<NetworkDto>(path, { method, body }));
      return true;
    });
  const requests = n.organizations.filter((o) => o.leaveRequest);
  const pct = n.pool
    ? Math.min(100, Math.round((n.assigned / n.pool) * 100))
    : 0;

  return (
    <>
      <H1 sub="Every organization keeps its own members, spaces, join code and administrators. You see seat counts and member totals only, never journals, prayer requests, assessment answers or messages.">
        {n.name} network
      </H1>
      <ErrorText>{error}</ErrorText>

      {n.belowMinimum && (
        <section className="mb-4 rounded-card bg-warn-soft p-4">
          <p className="text-[15px] font-semibold text-warn">Below minimum</p>
          <p className="mt-0.5 text-[14px] text-ink">
            A Network is for at least {NETWORK_MIN_ORGS} organizations. You have{" "}
            {n.organizations.length}. Invite the rest below.
          </p>
        </section>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Organizations" value={String(n.organizations.length)} />
        <Stat
          label="Leader seats"
          value={n.pool === null ? "No limit" : `${n.assigned} of ${n.pool}`}
          sub={n.unassigned ? `${n.unassigned} not given yet` : undefined}
        />
        <Stat label="Leaders in use" value={String(n.leadersInUse)} />
        <Stat label="Members" value={String(n.members)} />
      </div>
      {n.pool !== null && (
        <div
          className="mb-6 h-2.5 overflow-hidden rounded-full bg-surface-line"
          role="img"
          aria-label={`${n.assigned} of ${n.pool} seats given to organizations`}
        >
          <div
            className="h-full rounded-full bg-brand"
            style={{ width: `${pct}%` }}
          />
        </div>
      )}

      <NetworkReport />

      {requests.length > 0 && (
        <Card className="mb-4">
          <Eyebrow className="mb-2">Asked to leave</Eyebrow>
          <ul className="divide-y divide-surface-line">
            {requests.map((o) => (
              <li key={o.churchId} className="py-3">
                <p className="text-[15px] font-semibold text-ink">{o.name}</p>
                <p className="text-[14px] text-ink-muted">
                  Asked {fmtDate(o.leaveRequest!.at)}
                  {o.leaveRequest!.by ? ` by ${o.leaveRequest!.by}` : ""}
                  {o.leaveRequest!.note ? `: “${o.leaveRequest!.note}”` : "."}
                </p>
                <p className="mt-1 text-[13px] text-ink-muted">
                  If it leaves, it keeps its members and spaces and moves to
                  Basic. Its seats return to your pool.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Button
                    className="!min-h-[40px] !px-3 text-[14px]"
                    disabled={busy}
                    onClick={() =>
                      void act(
                        `/network/organizations/${o.churchId}/leave/approve`,
                      )
                    }
                  >
                    Approve
                  </Button>
                  <Button
                    variant="secondary"
                    className="!min-h-[40px] !px-3 text-[14px]"
                    disabled={busy}
                    onClick={() =>
                      void act(
                        `/network/organizations/${o.churchId}/leave/keep`,
                      )
                    }
                  >
                    Keep in network
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,360px)] lg:items-start">
        <Card>
          <Eyebrow className="mb-2">Organizations</Eyebrow>
          <ul className="divide-y divide-surface-line">
            {n.organizations.map((o) => (
              <Org
                key={o.churchId}
                o={o}
                limited={n.pool !== null}
                busy={busy}
                act={act}
              />
            ))}
          </ul>
        </Card>

        <div className="space-y-4">
          <Invite n={n} set={set} />
          <Card>
            <Eyebrow className="mb-2">Recent changes</Eyebrow>
            {n.log.length === 0 ? (
              <p className="text-[14px] text-ink-muted">Nothing yet.</p>
            ) : (
              <ul className="space-y-2">
                {n.log.map((e) => (
                  <li key={e.id} className="text-[14px]">
                    <p className="text-ink">{e.text}</p>
                    <p className="text-[12px] text-ink-muted">
                      {fmtDate(e.at)}
                      {e.by ? ` · ${e.by}` : ""}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}

function Stat({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <Card>
      <p className="text-[13px] font-semibold text-ink-muted">{label}</p>
      <p className="mt-1 font-display text-[24px] font-extrabold text-ink">
        {value}
      </p>
      {sub && <p className="text-[13px] text-ink-muted">{sub}</p>}
    </Card>
  );
}

function Org({
  o,
  limited,
  busy,
  act,
}: {
  o: NetworkOrgDto;
  limited: boolean;
  busy: boolean;
  act: (
    path: string,
    method?: "POST" | "PUT" | "DELETE",
    body?: unknown,
  ) => Promise<boolean | undefined>;
}) {
  const [editing, setEditing] = useState(false);
  const [seats, setSeats] = useState(String(o.seats ?? ""));
  const [confirmRemove, setConfirmRemove] = useState(false);
  const floor = Math.max(1, o.leadersInUse);
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[15px] font-semibold text-ink">
            {o.name}{" "}
            {o.isOwner && (
              <span className="font-normal text-ink-muted">· owner</span>
            )}
          </p>
          <p className="text-[14px] text-ink-muted">
            {limited ? `${o.seats} seats · ` : ""}
            {o.leadersInUse} {o.leadersInUse === 1 ? "leader" : "leaders"} in
            use · {o.members} {o.members === 1 ? "member" : "members"}
            {o.city ? ` · ${o.city}` : ""}
          </p>
        </div>
        {o.leaveRequest && <Pill tone="amber">Asked to leave</Pill>}
      </div>
      {editing ? (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void act(`/network/organizations/${o.churchId}/seats`, "PUT", {
              seats: Number(seats),
            }).then((ok) => ok && setEditing(false));
          }}
        >
          <Field label={`Leader seats (at least ${floor})`}>
            <input
              className={`${inputClass} w-32`}
              inputMode="numeric"
              value={seats}
              onChange={(e) => setSeats(e.target.value.replace(/\D/g, ""))}
              autoFocus
            />
          </Field>
          <div className="mb-4 flex gap-2">
            <Button type="submit" disabled={busy || Number(seats) < floor}>
              Save
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setEditing(false)}
            >
              Cancel
            </Button>
          </div>
        </form>
      ) : confirmRemove ? (
        <div className="mt-2 rounded-xl bg-surface p-3">
          <p className="text-[14px] text-ink">
            Remove {o.name}? It keeps its members and spaces and moves to Basic.
            Its seats return to your pool.
          </p>
          <div className="mt-2 flex gap-2">
            <Button
              className="!min-h-[40px] !px-3 text-[14px]"
              disabled={busy}
              onClick={() =>
                void act(`/network/organizations/${o.churchId}/remove`).then(
                  (ok) => ok && setConfirmRemove(false),
                )
              }
            >
              Remove
            </Button>
            <Button
              variant="secondary"
              className="!min-h-[40px] !px-3 text-[14px]"
              onClick={() => setConfirmRemove(false)}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-2 flex flex-wrap gap-3 text-[14px]">
          {limited && (
            <button
              className="font-semibold text-brand underline"
              onClick={() => (
                setSeats(String(o.seats ?? floor)),
                setEditing(true)
              )}
            >
              Change seats
            </button>
          )}
          {!o.isOwner && (
            <button
              className="font-semibold text-ink-muted underline"
              onClick={() => setConfirmRemove(true)}
            >
              Remove from network
            </button>
          )}
        </div>
      )}
    </li>
  );
}

function Invite({
  n,
  set,
}: {
  n: NetworkOwnerDto;
  set: (d: NetworkDto) => void;
}) {
  const [orgName, setOrgName] = useState("");
  const [email, setEmail] = useState("");
  const [seats, setSeats] = useState("");
  const [sent, setSent] = useState<NetworkInviteCreatedDto | null>(null);
  const [copied, setCopied] = useState(false);
  const { busy, error, run } = useAction();
  const invite = () =>
    run(async () => {
      const r = await api<NetworkInviteCreatedDto>("/network/invites", {
        method: "POST",
        body: { orgName, email, seats: seats ? Number(seats) : null },
      });
      setSent(r);
      setCopied(false);
      setOrgName("");
      setEmail("");
      setSeats("");
      set(await api<NetworkDto>("/network"));
    });
  const cancel = (id: string) =>
    run(async () =>
      set(
        await api<NetworkDto>(`/network/invites/${id}`, { method: "DELETE" }),
      ),
    );

  return (
    <Card>
      <Eyebrow className="mb-2">Invite an organization</Eyebrow>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void invite();
        }}
      >
        <Field label="Organization name">
          <input
            className={inputClass}
            value={orgName}
            onChange={(e) => setOrgName(e.target.value)}
            maxLength={120}
            placeholder="Grace Chapel Uyo"
          />
        </Field>
        <Field
          label="Its administrator's email"
          hint={`They get a link that works for ${NETWORK_INVITE_DAYS} days and accept as that organization's administrator.`}
        >
          <input
            className={inputClass}
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            maxLength={200}
            placeholder="admin@gracechapel.org"
          />
        </Field>
        {n.pool !== null && (
          <Field
            label="Leader seats to give (optional)"
            hint="Empty: as many as it has leaders when it joins. They come from free seats, then from your own spare seats."
          >
            <input
              className={inputClass}
              inputMode="numeric"
              value={seats}
              onChange={(e) => setSeats(e.target.value.replace(/\D/g, ""))}
            />
          </Field>
        )}
        <ErrorText>{error}</ErrorText>
        <Button
          type="submit"
          full
          disabled={busy || orgName.trim().length < 2 || !email.includes("@")}
        >
          Send invitation
        </Button>
      </form>

      {sent && (
        <div className="mt-3 rounded-xl bg-brand-soft p-3 text-[14px] text-ink">
          <p>
            {sent.emailed
              ? `Sent to ${sent.invite.email}.`
              : `We could not email ${sent.invite.email}. Share this link with them instead.`}{" "}
            You can also share the link yourself:
          </p>
          <p className="mt-1 break-all font-mono text-[12px]">{sent.link}</p>
          <button
            className="mt-1 font-semibold text-brand underline"
            onClick={() => {
              void navigator.clipboard
                ?.writeText(sent.link)
                .then(() => setCopied(true));
            }}
          >
            {copied ? "Copied" : "Copy link"}
          </button>
        </div>
      )}

      {n.invites.length > 0 && (
        <div className="mt-4 border-t border-surface-line pt-3">
          <p className="mb-1 text-[14px] font-bold text-ink">Waiting</p>
          <ul className="space-y-2">
            {n.invites.map((i) => (
              <li
                key={i.id}
                className="flex items-start justify-between gap-2 text-[14px]"
              >
                <span className="min-w-0">
                  <span className="font-semibold text-ink">{i.orgName}</span>
                  <span className="block truncate text-ink-muted">
                    {i.email}
                    {i.seats ? ` · ${i.seats} seats` : ""} · until{" "}
                    {fmtDate(i.expiresAt)}
                  </span>
                </span>
                <button
                  className="shrink-0 font-semibold text-ink-muted underline"
                  disabled={busy}
                  onClick={() => void cancel(i.id)}
                >
                  Cancel
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}
