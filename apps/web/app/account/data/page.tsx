"use client";
// Your data: download a copy, or delete the account after 14 days.
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { DELETION_WAIT_DAYS, DELETION_WORD, type DeletionBlockerDto, type MyDataDto } from "@daveup/shared";
import { fmtDate } from "@/components/console/billing";
import { Button, Card, ErrorText, Field, H1, Loading, Screen, TopBar, inputClass } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { formatPhone } from "@/lib/labels";
import { useSession } from "@/lib/session";

const mb = (bytes: number) => (bytes < 1024 * 1024 ? "less than 1 MB" : `${Math.round(bytes / 1024 / 1024).toLocaleString("en")} MB`);

export default function YourData() {
  const { me, loading, reload } = useSession();
  const router = useRouter();
  const data = useApi<MyDataDto>(me ? "/me/data" : null);
  useEffect(() => {
    if (!loading && !me) router.replace("/signin");
  }, [loading, me, router]);
  if (!me || (data.loading && !data.data)) return <Loading />;
  const d = data.data;
  const changed = (next: MyDataDto) => {
    data.setData(next);
    void reload();
  };

  return (
    <Screen narrow>
      <TopBar back={true} title="Your data" />
      <H1 sub="Download a copy of everything DaveUp holds about you, or delete your account.">Your data</H1>
      <ErrorText>{data.error?.message}</ErrorText>
      {d && (
        <>
          {d.deletion && <Waiting due={d.deletion.dueAt} onKept={changed} />}
          <Copy d={d} onDownload={() => setTimeout(() => void data.reload(), 3000)} />
          {!d.deletion && <Delete d={d} onAsked={changed} />}
        </>
      )}
    </Screen>
  );
}

function Waiting({ due, onKept }: { due: string; onKept: (d: MyDataDto) => void }) {
  const { busy, error, run } = useAction();
  return (
    <Card className="mb-4">
      <h2 className="text-[18px] font-bold text-ink">Your account will be deleted on {fmtDate(due)}</h2>
      <p className="mb-4 mt-1 text-[15px] text-ink-muted">Everything works as usual until then. After that day it cannot be undone.</p>
      <ErrorText>{error}</ErrorText>
      <Button disabled={busy} onClick={() => run(async () => onKept(await api<MyDataDto>("/me/deletion", { method: "DELETE" })))}>
        {busy ? "Saving…" : "Keep my account"}
      </Button>
    </Card>
  );
}

function Copy({ d, onDownload }: { d: MyDataDto; onDownload: () => void }) {
  return (
    <Card className="mb-4">
      <h2 className="text-[18px] font-bold text-ink">Download your data</h2>
      <p className="mt-1 text-[15px] text-ink-muted">
        A ZIP file with your profile, journal, goals, messages you sent, courses, payments and more, as pages to read and as JSON to move to another service.
        {d.files.count > 0 && ` It includes your ${d.files.count === 1 ? "file" : `${d.files.count} files`} (${mb(d.files.bytes)}).`}
      </p>
      <p className="mb-4 mt-2 text-[14px] text-ink-muted">It has private things in it, so do not download it on a shared device.</p>
      {d.exportsLeft > 0 ? (
        <a href="/api/me/export" onClick={onDownload} className="glass-pill inline-flex min-h-[48px] w-full items-center justify-center rounded-2xl px-6 font-display text-[15px] font-bold text-ink md:w-auto">
          Download my data
        </a>
      ) : (
        <p className="text-[15px] font-semibold text-ink">You have downloaded it several times already. Try again in an hour.</p>
      )}
    </Card>
  );
}

function Blocker({ b }: { b: DeletionBlockerDto }) {
  const [title, sub] =
    b.kind === "staff"
      ? ["You are on the DaveUp team", "Ask a Super Admin to remove your staff role first."]
      : b.kind === "network"
        ? [`${b.churchName} owns a network`, "Its organizations depend on it. Write to support@daveup.app to hand it over."]
        : [`You are the only administrator of ${b.churchName}`, "Open that organization, go to Members, choose someone and make them an administrator."];
  return (
    <div className="py-3">
      <p className="break-words text-[16px] font-semibold text-ink">{title}</p>
      <p className="mt-0.5 text-[14px] text-ink-muted">{sub}</p>
    </div>
  );
}

function Delete({ d, onAsked }: { d: MyDataDto; onAsked: (d: MyDataDto) => void }) {
  const [stage, setStage] = useState<"view" | "confirm">("view");
  const [word, setWord] = useState("");
  const [code, setCode] = useState("");
  const { busy, error, setError, run } = useAction();
  const to = d.codeTo ? (d.codeTo.by === "phone" ? formatPhone(d.codeTo.to) : d.codeTo.to) : null;

  const start = () =>
    run(async () => {
      if (d.codeTo) await api("/me/deletion/code", { method: "POST" });
      setWord("");
      setCode("");
      setStage("confirm");
    });
  const ask = () => run(async () => onAsked(await api<MyDataDto>("/me/deletion", { method: "POST", body: { confirm: word, ...(d.codeTo ? { code } : {}) } })));

  return (
    <Card>
      <h2 className="text-[18px] font-bold text-ink">Delete your account</h2>
      <p className="mt-1 text-[15px] text-ink-muted">Your account is deleted {DELETION_WAIT_DAYS} days after you ask. You can change your mind until then.</p>
      {d.blockers.length > 0 ? (
        <>
          <p className="mt-4 text-[15px] font-semibold text-ink">First, this has to be settled:</p>
          <div className="divide-y divide-surface-line">
            {d.blockers.map((b) => (
              <Blocker key={b.kind + b.churchId} b={b} />
            ))}
          </div>
        </>
      ) : (
        <>
          <ul className="mb-4 mt-4 list-disc space-y-2 pl-5 text-[15px] text-ink">
            <li>
              <b>Deleted:</b> your profile, journal, files, goals, assessments, reflections, course work and certificates. Projects, boards and team notes you own go too, also for the people you share them with.
            </li>
            <li>
              <b>Ended:</b> your place in every organization, and your discipleship relationships.
            </li>
            <li>
              <b>Kept without your name:</b> messages and files you shared in chats, what you made for an organization, attendance, safety reports and payment records. Delete any message you do not want to leave behind.
            </li>
            {d.closes.length > 0 && (
              <li>
                <b>Closed:</b> {d.closes.join(", ")}. Nobody else is in it, and its plan will not renew.
              </li>
            )}
          </ul>
          {stage === "view" ? (
            <>
              <ErrorText>{error}</ErrorText>
              <Button variant="danger" disabled={busy} onClick={start}>
                {busy ? "Please wait…" : "Delete my account"}
              </Button>
            </>
          ) : (
            <form onSubmit={(e) => (e.preventDefault(), void ask())}>
              {to && (
                <Field label="6-digit code" hint={`We sent it to ${to}.`}>
                  <input className={`${inputClass} text-center text-[22px] tracking-[0.4em]`} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus />
                </Field>
              )}
              <Field label={`Type ${DELETION_WORD} to confirm`}>
                <input className={inputClass} autoComplete="off" autoCapitalize="characters" value={word} onChange={(e) => setWord(e.target.value)} />
              </Field>
              <ErrorText>{error}</ErrorText>
              <div className="flex flex-col gap-2 md:flex-row md:gap-3">
                <Button type="submit" variant="danger" disabled={busy || word.trim().toUpperCase() !== DELETION_WORD || (!!to && code.length !== 6)}>
                  {busy ? "Please wait…" : `Delete in ${DELETION_WAIT_DAYS} days`}
                </Button>
                <Button type="button" variant="ghost" onClick={() => (setError(null), setStage("view"))}>
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </>
      )}
      <p className="mt-5 text-[14px] text-ink-muted">
        More in the{" "}
        <Link href="/privacy" className="font-semibold text-brand hover:underline">
          Privacy Policy
        </Link>
        .
      </p>
    </Card>
  );
}
