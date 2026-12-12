"use client";
// Activity (V3 "activity"): requests, growth steps and organization news that
// concern you, newest first, with the unread ones marked. Opening it clears
// the dot on the bell. Message replies and mentions stay in Spaces.
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { ActivityDto, ActivityItemDto } from "@daveup/shared";
import { Loading, Screen } from "@/components/ui";
import { Empty, ICONS, Ico, PageHead, Tabs, ago } from "@/components/care/kit";
import { api, useApi } from "@/lib/api";
import { markActivitySeen } from "@/lib/activity";
import { useGuard } from "@/lib/session";

type Tab = "all" | ActivityItemDto["group"];

const ICON_OF: Record<ActivityItemDto["group"], string> = {
  requests: ICONS.users,
  growth: ICONS.target,
  organization: ICONS.shield,
  other: ICONS.bell,
};

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return "Today";
  const y = new Date();
  y.setDate(y.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  const week = new Date();
  week.setDate(week.getDate() - 7);
  return d > week ? "This week" : "Earlier";
}

export default function ActivityPage() {
  const { me, ready } = useGuard("person");
  const data = useApi<ActivityDto>(ready ? "/activity" : null);
  const [tab, setTab] = useState<Tab>("all");
  const marked = useRef(false);

  // Mark everything seen once the list has shown, but keep this visit's dots.
  useEffect(() => {
    if (!data.data || marked.current) return;
    marked.current = true;
    if (data.data.unread > 0) api("/activity/seen", { method: "POST" }).then(markActivitySeen, () => {});
  }, [data.data]);

  const items = useMemo(() => (data.data?.items ?? []).filter((i) => tab === "all" || i.group === tab), [data.data, tab]);
  const groups = useMemo(() => {
    const out: [string, ActivityItemDto[]][] = [];
    for (const i of items) {
      const l = dayLabel(i.createdAt);
      const g = out.find(([k]) => k === l);
      if (g) g[1].push(i);
      else out.push([l, [i]]);
    }
    return out;
  }, [items]);

  if (!ready || !me) return <Loading />;
  const counts = (g: Tab) => (data.data?.items ?? []).filter((i) => g === "all" || i.group === g).length;

  return (
    <Screen nav narrow>
      <PageHead
        title="Activity"
        back="/home"
        action={
          <Link href="/account" aria-label="Notification settings" className="glass-pill flex h-11 w-11 items-center justify-center rounded-full text-ink">
            <Ico d={ICONS.gear} size={20} />
          </Link>
        }
      />
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        options={[
          ["all", "All"],
          ["requests", `Requests${counts("requests") ? ` · ${counts("requests")}` : ""}`],
          ["growth", "Growth"],
          ["organization", "Organization"],
        ]}
      />
      {data.loading && !data.data ? (
        <Loading />
      ) : data.error ? (
        <p className="py-10 text-center text-[15px] text-ink-muted">Activity could not load. Try again in a moment.</p>
      ) : !items.length ? (
        <Empty icon={ICONS.bell} title="Nothing new" text="Requests, growth plan steps, meetings and news from your organization appear here." />
      ) : (
        groups.map(([label, list]) => (
          <section key={label}>
            <p className="mb-2 mt-6 px-1 text-[13px] font-extrabold tracking-[0.12em] text-ink-muted first:mt-0">{label.toUpperCase()}</p>
            <div className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
              {list.map((i) => {
                const body = (
                  <>
                    <span className={`relative flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border ${i.unread ? "border-[#5B8CFF]/40 bg-[#5B8CFF]/15 text-[#8FB0FF]" : "border-[var(--glass-line)] bg-ink/[0.06] text-ink"}`}>
                      <Ico d={ICON_OF[i.group]} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={`block text-[15.5px] leading-snug text-ink ${i.unread ? "font-bold" : "font-semibold"}`}>{i.title}</span>
                      {i.text && <span className="mt-0.5 line-clamp-2 block text-[13.5px] leading-snug text-ink-muted">{i.text}</span>}
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1.5">
                      <span className="text-[12.5px] text-ink-muted">{ago(i.createdAt)}</span>
                      {i.unread && <span className="h-2.5 w-2.5 rounded-full bg-[#5B8CFF]" aria-label="New" />}
                    </span>
                  </>
                );
                const cls = "flex w-full items-start gap-3.5 px-4 py-3.5 text-left";
                return i.href ? (
                  <Link key={i.id} href={i.href} className={`${cls} hover:bg-[var(--glass-fill-hover)]`}>
                    {body}
                  </Link>
                ) : (
                  <div key={i.id} className={cls}>
                    {body}
                  </div>
                );
              })}
            </div>
          </section>
        ))
      )}
      <p className="mt-8 px-1 text-[13px] leading-relaxed text-ink-muted">Activity keeps 90 days. Replies and mentions in chats stay in Spaces. Scores, answers and reflections never appear here.</p>
    </Screen>
  );
}
