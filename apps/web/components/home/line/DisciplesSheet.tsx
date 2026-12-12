"use client";
// "Your disciples": what opens when you tap yourself, the leader, at the
// centre of the orbit. Your own results and plan, a message to everyone you
// disciple, requests waiting for you, and each disciple with their Priest and
// King scores and quick links to results, growth plan and chat.
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { MAX_ACTIVE_DISCIPLES, type ConversationDetailDto, type LineDto, type LineScoresDto, type MeDto, type RelationshipDto } from "@daveup/shared";
import { Button, Sheet } from "@/components/ui";
import { deltas } from "@/components/rel/Growth";
import { api, useApi } from "@/lib/api";
import { useAvatars } from "@/lib/avatars";
import { Avatar } from "./model";

const STATUS: Record<string, string> = {
  accepted_baseline_pending: "Getting started · baseline due",
  paused: "Paused",
};

export function DisciplesSheet({ me, line, rels, onClose, onChanged }: { me: MeDto; line: LineDto; rels: RelationshipDto[]; onClose: () => void; onChanged: () => void }) {
  const router = useRouter();
  const { urlFor } = useAvatars();
  const scores = useApi<LineScoresDto>("/line/scores");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);

  const isDiscipler = me.disciplerStatus === "approved";
  const up = line.discipler?.relationshipId ?? null;
  const myResults = up ? `/relationships/${up}` : "/assessments";
  const requests = rels.filter((r) => r.myRole === "discipler" && r.status === "requested" && r.awaiting === "me");
  const go = (href: string) => {
    onClose();
    router.push(href);
  };

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(null);
    }
  };

  const message = (personId: string) =>
    act(`msg:${personId}`, async () => {
      const c = await api<ConversationDetailDto>("/conversations/direct", { method: "POST", body: { personId } });
      go(`/messages/${c.id}`);
    });

  const scoreLine = (relationshipId: string | null, status: string | null) => {
    if (status && STATUS[status]) return STATUS[status];
    const pts = relationshipId ? scores.data?.[relationshipId] : undefined;
    if (!pts?.length) return scores.loading ? "Loading scores…" : "Scores after the first assessment";
    const { now } = deltas(pts);
    return `Priest ${now.faith ?? "n/a"} · King ${now.impact ?? "n/a"}`;
  };

  if (composing) return <MessageAll line={line} onBack={() => setComposing(false)} onClose={onClose} />;

  return (
    <Sheet title="Your disciples" onClose={onClose}>
      <Group>
        <PersonRow personId={me.person.id} name="You" avatarName={me.person.fullName ?? "You"} sub="Your results and plan">
          <IconButton label="Your results" onClick={() => go(myResults)}>{icons.results}</IconButton>
          <IconButton label="Your growth plan" onClick={() => go(up ? `${myResults}#plan` : myResults)}>{icons.plan}</IconButton>
        </PersonRow>
      </Group>

      {line.line.length > 0 && (
        <div className="mt-3">
          <Button type="button" variant="secondary" full onClick={() => setComposing(true)}>
            Message all
          </Button>
        </div>
      )}

      {error && <p className="mt-3 text-[13px] text-danger">{error}</p>}

      {requests.length > 0 && (
        <>
          <Section>Requests</Section>
          <Group>
            {requests.map((r) => {
              const done = r.baseline.disciple === "submitted";
              const photo = !!urlFor(r.other.personId);
              return (
                <PersonRow key={r.id} personId={r.other.personId} name={r.other.fullName} sub={`${done ? "Assessment done" : "Assessment not finished"} · ${photo ? "photo added" : "no photo yet"}`}>
                  <button
                    type="button"
                    disabled={!!busy || !isDiscipler}
                    onClick={() => void act(`ok:${r.id}`, () => api(`/relationships/${r.id}/accept`, { method: "POST", body: {} }))}
                    className="min-h-[44px] px-2 text-[13.5px] font-bold text-brand disabled:opacity-50"
                  >
                    {busy === `ok:${r.id}` ? "…" : "Approve"}
                  </button>
                  <button
                    type="button"
                    disabled={!!busy}
                    onClick={() => void act(`no:${r.id}`, () => api(`/relationships/${r.id}/decline`, { method: "POST", body: {} }))}
                    className="min-h-[44px] px-2 text-[13.5px] font-bold text-ink-muted disabled:opacity-50"
                  >
                    {busy === `no:${r.id}` ? "…" : "Decline"}
                  </button>
                </PersonRow>
              );
            })}
          </Group>
        </>
      )}

      <Section>
        Your disciples ({line.line.length} of {MAX_ACTIVE_DISCIPLES})
      </Section>
      {line.line.length ? (
        <Group>
          {line.line.map((p) => {
            const first = p.fullName.split(/\s+/)[0] ?? p.fullName;
            const rel = p.relationshipId ? `/relationships/${p.relationshipId}` : null;
            return (
              <PersonRow key={p.personId} personId={p.personId} name={first} avatarName={p.fullName} sub={scoreLine(p.relationshipId, p.status)}>
                <IconButton label={`${first}'s results`} onClick={() => rel && go(rel)} disabled={!rel}>{icons.results}</IconButton>
                <IconButton label={`${first}'s growth plan`} onClick={() => rel && go(`${rel}#plan`)} disabled={!rel}>{icons.plan}</IconButton>
                <IconButton label={`Message ${first}`} onClick={() => void message(p.personId)} disabled={!!busy}>{icons.message}</IconButton>
              </PersonRow>
            );
          })}
        </Group>
      ) : (
        <Group>
          <p className="px-2 py-3 text-[14px] text-ink-muted">No disciples yet. Tap a + on the orbit to find and invite someone.</p>
        </Group>
      )}

      <button type="button" onClick={() => go("/discipler-request")} className="mt-4 w-full py-2 text-center text-[13.5px] font-semibold text-ink-muted hover:text-ink">
        {isDiscipler ? "You are an approved discipler" : me.disciplerStatus === "requested" ? "Discipler request waiting for approval" : "Ask to become an approved discipler"}
      </button>
    </Sheet>
  );
}

/** One message, sent to each disciple in their own chat with you. */
function MessageAll({ line, onBack, onClose }: { line: LineDto; onBack: () => void; onClose: () => void }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ sent: number; failed: string[] } | null>(null);
  const n = line.line.length;

  const send = async () => {
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    let sent = 0;
    const failed: string[] = [];
    for (const p of line.line) {
      try {
        const c = await api<ConversationDetailDto>("/conversations/direct", { method: "POST", body: { personId: p.personId } });
        await api(`/conversations/${c.id}/messages`, { method: "POST", body: { body, clientId: crypto.randomUUID() } });
        sent++;
      } catch {
        failed.push(p.fullName.split(/\s+/)[0] ?? p.fullName);
      }
    }
    setSending(false);
    setResult({ sent, failed });
  };

  return (
    <Sheet title="Message all disciples" onClose={onClose}>
      {result ? (
        <div className="py-2 text-center">
          <p className="text-[16px] font-semibold text-ink">
            Sent to {result.sent} of {n} disciples
          </p>
          {result.failed.length > 0 && <p className="mt-1 text-[13.5px] text-danger">Not sent to {result.failed.join(", ")}. You can message them one by one.</p>}
          <div className="mt-4">
            <Button type="button" full onClick={onClose}>
              Done
            </Button>
          </div>
        </div>
      ) : (
        <>
          <p className="mb-2 text-[13.5px] text-ink-muted">Goes to all {n} of your disciples, each in their own chat with you.</p>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={5}
            maxLength={4000}
            autoFocus
            aria-label="Message"
            placeholder="Write a message"
            className="w-full resize-none rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] p-3 text-[15px] text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-glow"
          />
          <div className="mt-3 flex gap-2">
            <Button type="button" variant="secondary" full onClick={onBack} disabled={sending}>
              Back
            </Button>
            <Button type="button" full onClick={() => void send()} disabled={sending || !text.trim()}>
              {sending ? "Sending…" : "Send"}
            </Button>
          </div>
        </>
      )}
    </Sheet>
  );
}

function Section({ children }: { children: ReactNode }) {
  return <p className="mb-2 mt-5 px-1 font-display text-[15px] font-bold text-ink">{children}</p>;
}

function Group({ children }: { children: ReactNode }) {
  return <div className="divide-y divide-[var(--glass-line)] rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] px-2.5">{children}</div>;
}

function PersonRow({ personId, name, avatarName, sub, children }: { personId: string; name: string; avatarName?: string; sub: string; children: ReactNode }) {
  return (
    <div className="flex min-h-[68px] items-center gap-3 py-2">
      <Avatar name={avatarName ?? name} seed={personId} size={46} />
      <span className="min-w-0 flex-1">
        <b className="block truncate text-[15.5px] font-bold text-ink">{name}</b>
        <span className="line-clamp-2 block text-[12.5px] leading-snug text-ink-muted">{sub}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5">{children}</span>
    </div>
  );
}

function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--glass-line)] text-brand transition-colors hover:bg-[var(--glass-fill-hover)] disabled:opacity-40"
    >
      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {children}
      </svg>
    </button>
  );
}

const icons = {
  results: (
    <>
      <path d="M6 20v-6" />
      <path d="M12 20V6" />
      <path d="M18 20v-9" />
    </>
  ),
  plan: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M8.5 12.2l2.4 2.4 4.6-4.9" />
    </>
  ),
  message: <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 4v-4A1.5 1.5 0 0 1 4 14.5z" />,
};
