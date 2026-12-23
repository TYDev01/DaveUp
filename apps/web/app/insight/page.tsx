"use client";
// Leader insight: who has gone quiet, which monthly checks are late, what is
// waiting for an answer, and the week ahead. The weekly brief opens this page.
import { useState, type ReactNode } from "react";
import { INSIGHT_AHEAD_DAYS, QUIET_DAYS, QUIET_LOOK_BACK_DAYS, type LateCheckDto, type LeaderInsightDto, type QuietPersonDto, type WaitingDto } from "@daveup/shared";
import { Loading, Screen } from "@/components/ui";
import { PersonPanel } from "@/components/spaces/People";
import { NotifySettings } from "@/components/spaces/Settings";
import { Av, Btn, Empty, Grp, IconBtn, Note, Row, Sec, Skel, Tile, View, useLayers, type IcName } from "@/components/spaces/kit";
import { useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

const days = (n: number) => (n === 1 ? "1 day" : `${n} days`);
const ago = (at: string) => {
  const n = Math.floor((Date.now() - Date.parse(at)) / 86_400_000);
  return n < 1 ? "today" : `${days(n)} ago`;
};
const when = (at: string) => new Date(at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const quietLine = (q: QuietPersonDto) => (q.lastAt ? `Nothing for ${days(q.days)}` : q.days >= QUIET_LOOK_BACK_DAYS ? `Nothing in the last ${QUIET_LOOK_BACK_DAYS} days` : `Nothing since they ${q.relationshipId ? "started" : "joined"} ${days(q.days)} ago`);
const placesOf = (q: QuietPersonDto) => [q.relationshipId ? "You disciple them" : null, ...q.spaces].filter(Boolean).join(" · ");
const checkLine = (c: LateCheckDto) => `${days(c.daysLate)} late · ${c.waitingOn === "you" ? "waiting for you" : c.waitingOn === "them" ? "waiting for them" : "neither of you has finished"}`;

const WAITING: Record<WaitingDto["kind"], { icon: IcName; title: (w: WaitingDto) => string; sub: string }> = {
  disciple: { icon: "users", title: (w) => w.name!, sub: "Asked you to disciple them" },
  space: { icon: "users", title: (w) => w.name!, sub: "asked to join" },
  member: { icon: "check", title: (w) => (w.count === 1 ? "1 new member" : `${w.count} new members`), sub: "Waiting for approval" },
  discipler: { icon: "check", title: (w) => (w.count === 1 ? "1 discipler request" : `${w.count} discipler requests`), sub: "Waiting for approval" },
};

export default function LeaderInsight() {
  const { ready } = useGuard("member");
  if (!ready) return <Loading />;
  return (
    <Screen fill nav>
      <div className="sp">
        <Insight />
      </div>
    </Screen>
  );
}

function Insight() {
  const { me } = useGuard("member");
  const { open } = useLayers();
  const { data, error } = useApi<LeaderInsightDto>("/insight");
  const settings = <IconBtn n="bell" label="Weekly brief settings" onClick={() => open(() => <NotifySettings />)} />;

  let body: ReactNode;
  if (error?.code === "PLAN_NEEDED")
    body = (
      <Empty n="pulse" title="Leader insight is part of Pro" action={me?.membership?.isAdmin ? <Btn half href="/admin/billing">See plans</Btn> : undefined}>
        See who has gone quiet, which monthly checks are late and what is waiting for you, with a brief every Monday. It comes with the Pro, Campus and Network plans.
      </Empty>
    );
  else if (error?.status === 403) body = <Empty n="pulse" title="For leaders">Leader insight opens when you lead a cell or department, or disciple someone.</Empty>;
  else if (error && !data) body = <Empty n="wifi" title="Could not load leader insight">{error.message}</Empty>;
  else if (!data) body = <Skel />;
  else {
    const clear = !data.quiet.length && !data.quietSpaces.length && !data.checks.length && !data.waiting.length;
    body = (
      <>
        {clear && (
          <Empty n="check" title="Nothing needs you right now">
            {data.people ? "Nobody has gone quiet, no monthly check is late and nothing is waiting for an answer." : "When you lead a space or disciple someone, this shows who may need a word from you."}
          </Empty>
        )}
        <List title="Waiting for your answer" items={data.waiting}>
          {(w) => (
            <Row
              key={w.kind + w.href}
              href={w.href}
              lead={<Tile n={WAITING[w.kind].icon} />}
              title={WAITING[w.kind].title(w)}
              sub={`${w.kind === "space" ? `${w.count === 1 ? "1 person" : `${w.count} people`} ` : ""}${WAITING[w.kind].sub} · ${w.count > 1 ? "oldest " : ""}${ago(w.since)}`}
            />
          )}
        </List>
        <List title="Late monthly checks" items={data.checks}>
          {(c) => <Row key={c.relationshipId} href={`/relationships/${c.relationshipId}`} lead={<Av id={c.personId} name={c.fullName} dot={false} />} title={c.fullName} sub={checkLine(c)} />}
        </List>
        <List title="Gone quiet" items={data.quiet}>
          {(q) => (
            <Row
              key={q.personId}
              {...(q.relationshipId ? { href: `/relationships/${q.relationshipId}` } : { onClick: () => open(() => <PersonPanel id={q.personId} />) })}
              lead={<Av id={q.personId} name={q.fullName} dot={false} />}
              title={q.fullName}
              sub={quietLine(q)}
              sub2={placesOf(q)}
            />
          )}
        </List>
        <List title="Quiet spaces" items={data.quietSpaces}>
          {(s) => <Row key={s.id} href={`/messages/spaces/${s.id}`} lead={<Tile n="users" />} title={s.name} sub={`No activity from anyone for ${days(s.days)}`} />}
        </List>
        <List title={`Next ${INSIGHT_AHEAD_DAYS} days`} items={data.meetings}>
          {(m) => <Row key={m.kind + m.id} href={m.href} lead={<Tile n={m.kind === "one_to_one" ? "users" : "video"} />} title={m.title} sub={[when(m.startsAt!), m.detail].filter(Boolean).join(" · ")} />}
        </List>
        <Note>
          Quiet means no sign of someone for {QUIET_DAYS} days in the places you lead: messages, meeting check-ins and answers, or practice, reflections and one-to-ones with people you disciple. It may only mean they were busy or came in person. It never uses online status, and never shows what anyone wrote or scored.
        </Note>
      </>
    );
  }
  return (
    <View title="Leader insight" back="/tools" right={data && settings}>
      {body}
    </View>
  );
}

const FIRST = 8;
function List<T>({ title, items, children }: { title: string; items: T[]; children: (item: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  return (
    <>
      <Sec>{items.length > 1 ? `${title} (${items.length})` : title}</Sec>
      <Grp>{(all ? items : items.slice(0, FIRST)).map(children)}</Grp>
      {!all && items.length > FIRST && (
        <div style={{ padding: "8px 16px 0" }}>
          <Btn alt onClick={() => setAll(true)}>Show all {items.length}</Btn>
        </div>
      )}
    </>
  );
}
