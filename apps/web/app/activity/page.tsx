"use client";
// Notifications (Dv.html "activity"): one inbox for Spaces, Journal,
// Resources and your growth. Each stays marked until you open it, or mark
// them all. Requests to join a space you lead are answered right here.
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { ActivityDto, ActivityItemDto } from "@daveup/shared";
import { Loading, Screen } from "@/components/ui";
import { shortWhen } from "@/components/chat/kit";
import { Btn, Chips, Empty, Err, Grp, IconBtn, Li, Row, Sec, Set, Skel, Tile, View, useLayers, type IcName } from "@/components/spaces/kit";
import { NotifySettings } from "@/components/spaces/Settings";
import { activityChanged } from "@/lib/activity";
import { api, useApi } from "@/lib/api";
import { useRealtimeEvent } from "@/lib/realtime";
import { useGuard } from "@/lib/session";

type Tab = "all" | "requests" | ActivityItemDto["source"];
const SOURCE: Record<ActivityItemDto["source"], [string, IcName]> = {
  spaces: ["Spaces", "thread"],
  journal: ["Journal", "edit"],
  resources: ["Resources", "file"],
  growth: ["Growth", "flag"],
  organization: ["Organization", "users"],
};
const TABS: [Tab, string][] = [["all", "All"], ["spaces", "Spaces"], ["journal", "Journal"], ["resources", "Resources"], ["growth", "Growth"], ["requests", "Requests"]];
const inTab = (i: ActivityItemDto, t: Tab) => t === "all" || (t === "requests" ? i.group === "requests" || !!i.request : i.source === t);

function dayOf(iso: string): "Today" | "Yesterday" | "Earlier" {
  const d = new Date(iso).toDateString();
  const y = new Date();
  if (d === y.toDateString()) return "Today";
  y.setDate(y.getDate() - 1);
  return d === y.toDateString() ? "Yesterday" : "Earlier";
}

export default function Notifications() {
  const { me, ready } = useGuard("person");
  const data = useApi<ActivityDto>(ready ? "/activity" : null);
  const [tab, setTab] = useState<Tab>("all");
  const [error, setError] = useState<string | null>(null);
  /** Requests answered just now. */
  const [answered, setAnswered] = useState<Record<string, "Approved" | "Declined">>({});
  const { open } = useLayers();
  const router = useRouter();
  useRealtimeEvent((e) => e.type === "activity" && void data.reload().catch(() => {}));
  const items = useMemo(() => data.data?.items ?? [], [data.data]);
  if (!ready || !me) return <Loading />;

  const member = me.membership?.status === "approved";
  const unread = (t: Tab) => items.filter((i) => i.unread && inTab(i, t)).length;
  const shown = items.filter((i) => inTab(i, tab));
  const days = (["Today", "Yesterday", "Earlier"] as const).map((d) => [d, shown.filter((i) => dayOf(i.createdAt) === d)] as const);
  const mark = (id: string | null) => data.setData((d) => (d ? { items: d.items.map((i) => (id && i.id !== id ? i : { ...i, unread: false })), unread: id ? Math.max(0, d.unread - 1) : 0 } : d));

  const readAll = async () => {
    mark(null);
    try {
      await api("/activity/seen", { method: "POST" });
    } catch (e) {
      setError((e as Error).message);
      void data.reload();
    }
    activityChanged();
  };
  const readOne = (i: ActivityItemDto) => {
    if (!i.unread) return;
    mark(i.id);
    void api(`/activity/${i.id}/read`, { method: "POST" }).then(activityChanged, () => {});
  };
  const answer = async (i: ActivityItemDto, approve: boolean) => {
    setError(null);
    try {
      await api(`/spaces/${i.request!.spaceId}/requests/${i.request!.personId}`, { method: "POST", body: { approve } });
      setAnswered((a) => ({ ...a, [i.id]: approve ? "Approved" : "Declined" }));
      readOne(i);
    } catch (e) {
      setError((e as Error).message);
      void data.reload();
    }
  };

  return (
    <Screen fill nav>
      <div className="sp">
        <View
          title="Notifications"
          back="/home"
          right={<IconBtn n="check2" s={20} fill label="Mark all as read" disabled={!unread("all")} onClick={() => void readAll()} />}
          tabs={<Chips items={TABS.map(([id, label]) => [id, unread(id) ? `${label} · ${unread(id)}` : label] as const)} value={tab} onChange={setTab} />}
        >
          <Err onClose={() => setError(null)}>{error}</Err>
          {!data.data ? (
            data.error ? <Empty n="wifi" title="Could not load notifications">{data.error.message}</Empty> : <Skel />
          ) : !shown.length ? (
            <Empty n="bell" title="Nothing here yet">Mentions, requests, tasks, classes and reminders appear here.</Empty>
          ) : (
            days.map(
              ([day, list]) =>
                list.length > 0 && (
                  <section key={day}>
                    <Sec>{day}</Sec>
                    <Grp>
                      {list.map((i) => {
                        const done = answered[i.id];
                        const ask = !!i.request && !done;
                        return (
                          <Row
                            key={i.id}
                            top
                            lead={<Tile n={SOURCE[i.source][1]} s={48} />}
                            title={<span style={{ whiteSpace: "normal", fontWeight: i.unread ? 700 : 600 }}>{i.title}</span>}
                            sub={i.text ?? undefined}
                            sub2={
                              <>
                                {SOURCE[i.source][0]}
                                {ask && (
                                  <span style={{ display: "flex", gap: 8, marginTop: 8 }}>
                                    <Btn small onClick={() => void answer(i, true)}>Approve</Btn>
                                    <Btn small alt onClick={() => void answer(i, false)}>Decline</Btn>
                                  </span>
                                )}
                                {done && <b style={{ display: "block", marginTop: 6, fontSize: 13 }}>{done}</b>}
                              </>
                            }
                            onClick={ask || done || (!i.href && !i.unread) ? undefined : () => (readOne(i), i.href && router.push(i.href))}
                            end={
                              <span className="end">
                                <span className="when">{shortWhen(i.createdAt)}</span>
                                {i.unread && <i className="sp-un" role="img" aria-label="Unread" />}
                              </span>
                            }
                          />
                        );
                      })}
                    </Grp>
                  </section>
                ),
            )
          )}
          <Set style={{ margin: "16px 16px 0" }}>
            {member ? (
              <Li icon="bell" title="Notification settings" sub="Sounds, mentions and quiet hours" onClick={() => open(() => <NotifySettings />)} />
            ) : (
              <Li icon="bell" title="Notification settings" sub="Emails and account" href="/account" />
            )}
          </Set>
        </View>
      </div>
    </Screen>
  );
}
