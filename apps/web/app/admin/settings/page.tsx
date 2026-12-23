"use client";
import Link from "next/link";
import { useState } from "react";
import type { AdminOverviewDto } from "@daveup/shared";
import { ConsoleScreen, useSignOut } from "@/components/ConsoleShell";
import { Button, Card, ErrorText, Eyebrow, H1, Loading, Row, inputClass } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { contactsOf } from "@/lib/labels";
import { useGuard, useSession } from "@/lib/session";
import { AdminTwoFactor } from "@/components/console/AdminTwoFactor";
import { NotifyToggle } from "@/components/EmailSettings";
import { ThemeSetting } from "@/components/ThemeToggle";

/** Show or hide the organization in the public organization search. */
function ListingToggle() {
  const church = useApi<{ listed: boolean }>("/church");
  const { busy, error, run } = useAction();
  if (!church.data) return null;
  const listed = church.data.listed;
  const toggle = () =>
    run(async () => {
      const r = await api<{ listed: boolean }>("/church/listing", { method: "PUT", body: { listed: !listed } });
      church.setData({ ...church.data!, listed: r.listed });
    });
  return (
    <div className="mt-3 flex items-start gap-4 border-t border-surface-line pt-4">
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold text-ink">Show in organization search</p>
        <p className="text-[14px] text-ink-muted">
          {listed ? "People can find your organization by name or city and ask to join. You still approve everyone." : "Hidden from search. People join with your code, invite link or QR code."}
        </p>
        {error && <p className="mt-1 text-[14px] text-danger">{error}</p>}
      </div>
      <button
        role="switch"
        aria-checked={listed}
        aria-label="Show in organization search"
        disabled={busy}
        onClick={() => void toggle()}
        className={`relative mt-1 h-7 w-12 shrink-0 rounded-full transition-colors ${listed ? "bg-brand" : "bg-surface-line"}`}
      >
        <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-card shadow transition-all ${listed ? "left-[22px]" : "left-0.5"}`} />
      </button>
    </div>
  );
}

/** The organization's name, with a Rename button that edits it in place. */
function OrgName({ name, city, onRenamed }: { name: string; city: string; onRenamed: () => Promise<void> }) {
  const { reload } = useSession();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const { busy, error, setError, run } = useAction();
  const save = () =>
    run(async () => {
      await api("/admin/organization/name", { method: "PUT", body: { name: value.trim() } });
      await Promise.all([onRenamed(), reload()]);
      setEditing(false);
    });
  if (!editing) {
    return (
      <div className="flex items-center gap-4 py-3">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[16px] font-semibold text-ink">{name}</p>
          <p className="text-[14px] text-ink-muted">{city}</p>
        </div>
        <button
          onClick={() => (setValue(name), setError(null), setEditing(true))}
          className="shrink-0 rounded-full border border-surface-line px-4 py-2 text-[14px] font-semibold text-brand hover:border-brand"
        >
          Rename
        </button>
      </div>
    );
  }
  return (
    <form className="py-3" onSubmit={(e) => (e.preventDefault(), void save())}>
      <label className="mb-1 block text-[14px] font-semibold text-ink" htmlFor="org-name">
        Organization name
      </label>
      <input id="org-name" className={inputClass} value={value} onChange={(e) => setValue(e.target.value)} maxLength={120} autoFocus />
      {error && <p className="mt-1 text-[14px] text-danger">{error}</p>}
      <div className="mt-3 flex gap-2">
        <Button type="submit" disabled={busy || value.trim().length < 3 || value.trim() === name} className="!w-auto px-6">
          {busy ? "Saving…" : "Save name"}
        </Button>
        <Button type="button" variant="secondary" onClick={() => setEditing(false)} className="!w-auto px-6">
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** The code people join with, and a new one when the old code has spread too far. */
function OrgCode({ code, onChanged }: { code: string; onChanged: () => Promise<void> }) {
  const [asking, setAsking] = useState(false);
  const [changed, setChanged] = useState(false);
  const { busy, error, setError, run } = useAction();
  const change = () =>
    run(async () => {
      await api("/admin/organization/code", { method: "POST" });
      await onChanged();
      setAsking(false);
      setChanged(true);
    });
  return (
    <div className="py-3">
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-[16px] font-semibold text-ink">Organization code</p>
          <p className="font-mono text-[14px] font-bold tracking-[0.2em] text-ink">{code}</p>
        </div>
        {!asking && (
          <button onClick={() => (setError(null), setChanged(false), setAsking(true))} className="shrink-0 rounded-full border border-surface-line px-4 py-2 text-[14px] font-semibold text-brand hover:border-brand">
            Change
          </button>
        )}
      </div>
      {changed && (
        <p role="status" className="mt-2 text-[14px] font-semibold text-ok">
          This is your new code. Share it, and replace any printed QR codes.
        </p>
      )}
      {asking && (
        <div className="mt-3">
          <p className="mb-3 text-[14px] text-ink-muted">The old code stops working straight away, and so do links and printed QR codes made with it. Members stay, and so do requests to join and email invitations.</p>
          {error && <p className="mb-2 text-[14px] text-danger">{error}</p>}
          <div className="flex gap-2">
            <Button disabled={busy} onClick={() => void change()} className="!w-auto px-6">
              {busy ? "Changing…" : "Get a new code"}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => setAsking(false)} className="!w-auto px-6">
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export default function Settings() {
  const { me, ready } = useGuard("admin");
  const ov = useApi<AdminOverviewDto>(ready ? "/admin/overview" : null);
  const signOut = useSignOut();
  const { busy, run } = useAction();

  if (!ready || ov.loading) return <Loading />;
  const c = ov.data?.church;

  return (
    <ConsoleScreen narrow>
      <H1 sub="Your organization and your administrator account.">Settings</H1>
      <ErrorText>{ov.error?.message}</ErrorText>

      {c && (
        <Card className="mb-4">
          <Eyebrow className="mb-1">Organization</Eyebrow>
          <div className="divide-y divide-surface-line">
            <OrgName name={c.name} city={c.city} onRenamed={ov.reload} />
            <Row href="/admin/setup/profile" title="Organization profile" sub="City, email and type" />
            <Row href="/admin/setup" title="Organization setup" sub="Departments, cells, administrators and invites" />
            <OrgCode code={c.joinCode} onChanged={ov.reload} />
            <Row title="Verification" sub={c.status === "verified" ? "Verified by DaveUp" : c.status === "suspended" ? "Suspended" : "Waiting for DaveUp verification"} />
            <Row href="/admin/billing" title="Plan and billing" sub={<span className="capitalize">{c.plan}</span>} />
            <Row href="/admin/access" title="Paid access" sub="Payout account, fee to join and payments" />
          </div>
          <ListingToggle />
        </Card>
      )}

      <AdminTwoFactor me={me!} />

      <Card className="mb-4 !py-2">
        <Row href="/admin/log" title="Activity log" sub="Who changed what in your organization" />
      </Card>

      <Card className="mb-4">
        <Eyebrow className="mb-1">Your account</Eyebrow>
        <div className="divide-y divide-surface-line">
          <Row href="/profile" title={me!.person.fullName} sub={contactsOf(me!.person)} />
          <Row title="Role" sub="Administrator" />
          <Row href="/account/two-factor" title="Two-factor sign-in" sub={me!.person.twoFactor ? "On" : "Off. Add a second step when you sign in"} />
          <Row href="/account/data" title="Your data" sub="Download a copy, or delete your account" />
        </div>
        <div className="mt-3 border-t border-surface-line pt-4">
          <NotifyToggle me={me!} />
        </div>
      </Card>

      <Card className="mb-4">
        <ThemeSetting />
      </Card>

      <Card className="mb-6">
        <Eyebrow className="mb-1">Member app</Eyebrow>
        <p className="mb-3 text-[14px] text-ink-muted">If you also disciple people or want to be discipled, use the member app. It is separate from the console.</p>
        <Link href="/home" className="text-[15px] font-semibold text-brand hover:underline">
          Open the member app
        </Link>
      </Card>

      <Button variant="secondary" disabled={busy} onClick={() => run(signOut)}>
        Sign out
      </Button>
    </ConsoleScreen>
  );
}
