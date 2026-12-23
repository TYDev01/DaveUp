"use client";
// The organization's activity log: who changed what, newest first.
import { useEffect, useState } from "react";
import { LOG_GROUPS, LOG_GROUP_NAME, LOG_LABEL, type LogGroup, type OrgLogDto, type OrgLogEntryDto } from "@daveup/shared";
import { ConsoleScreen } from "@/components/ConsoleShell";
import { Button, Card, ErrorText, H1, Loading, TopBar } from "@/components/ui";
import { api, useAction } from "@/lib/api";
import { useGuard } from "@/lib/session";

const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

export default function ActivityLog() {
  const { ready } = useGuard("admin");
  const [group, setGroup] = useState<LogGroup | null>(null);
  const [entries, setEntries] = useState<OrgLogEntryDto[] | null>(null);
  const [more, setMore] = useState(false);
  const { busy, error, setError, run } = useAction();

  const url = (before?: string) => `/admin/log?${new URLSearchParams({ ...(group ? { group } : {}), ...(before ? { before } : {}) })}`;
  useEffect(() => {
    if (!ready) return;
    // A slower answer for a filter they have left must not replace this one.
    let current = true;
    setEntries(null);
    setError(null);
    api<OrgLogDto>(url())
      .then((r) => current && (setEntries(r.entries), setMore(r.more)))
      .catch((e: Error) => current && (setEntries([]), setMore(false), setError(e.message)));
    return () => void (current = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, group]);
  if (!ready) return <Loading />;

  const older = () =>
    run(async () => {
      const r = await api<OrgLogDto>(url(entries!.at(-1)!.id));
      setEntries([...entries!, ...r.entries]);
      setMore(r.more);
    });
  const days: { day: string; entries: OrgLogEntryDto[] }[] = [];
  for (const e of entries ?? []) {
    const d = day(e.at);
    if (days.at(-1)?.day === d) days.at(-1)!.entries.push(e);
    else days.push({ day: d, entries: [e] });
  }

  return (
    <ConsoleScreen narrow>
      <TopBar back="/admin/settings" title="Activity log" />
      <H1 sub="Who changed what in your organization. Assessments, growth plans and discipleship meetings are private and never appear here.">Activity log</H1>
      <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:px-0" role="group" aria-label="Show">
        {[null, ...LOG_GROUPS].map((g) => (
          <button
            key={g ?? "all"}
            aria-pressed={group === g}
            disabled={busy}
            onClick={() => setGroup(g)}
            className={`shrink-0 rounded-full border px-4 py-2 text-[14px] font-semibold transition-colors ${group === g ? "border-ink bg-ink text-page" : "border-surface-line bg-card text-ink hover:border-ink-faint"}`}
          >
            {g ? LOG_GROUP_NAME[g] : "All"}
          </button>
        ))}
      </div>
      <ErrorText>{error}</ErrorText>
      {!entries ? (
        <Loading />
      ) : entries.length === 0 ? (
        !error && (
          <Card tone="soft">
            <p className="text-[15px]">Nothing here yet.</p>
          </Card>
        )
      ) : (
        <>
          {days.map((d) => (
            <section key={d.day} className="mb-5">
              <h2 className="mb-2 text-[14px] font-bold text-ink-muted">{d.day}</h2>
              <Card className="!py-1">
                <ul className="divide-y divide-surface-line">
                  {d.entries.map((e) => (
                    <li key={e.id} className="flex items-start gap-4 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-[15px] font-semibold text-ink">
                          {LOG_LABEL[e.action] ?? "Made a change"}
                          {e.about && <span className="font-normal">: {e.about}</span>}
                        </p>
                        <p className="break-words text-[14px] text-ink-muted">{[e.who, e.detail].filter(Boolean).join(" · ")}</p>
                      </div>
                      <time dateTime={e.at} className="shrink-0 text-[14px] text-ink-muted">
                        {time(e.at)}
                      </time>
                    </li>
                  ))}
                </ul>
              </Card>
            </section>
          ))}
          {more && (
            <Button variant="secondary" disabled={busy} onClick={older}>
              {busy ? "Loading…" : "Show older"}
            </Button>
          )}
        </>
      )}
    </ConsoleScreen>
  );
}
