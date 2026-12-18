"use client";
// One Community idea: vote, its status from DaveUp, and comments.
import { useRouter } from "next/navigation";
import { use, useState } from "react";
import { IDEA_STATUS_LABEL, IDEA_STATUSES, type IdeaDetailDto, type IdeaDto, type IdeaStatus } from "@daveup/shared";
import { Byline, CommunityProvider, ItemMenu, StatusPill, useCommunity } from "@/components/community/kit";
import { VoteButton } from "@/components/community/parts";
import { Button, Card, ErrorText, Field, Loading, Screen, TopBar, inputClass } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

export default function IdeaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { ready } = useGuard("person");
  if (!ready) return <Loading />;
  return (
    <CommunityProvider>
      <Idea id={id} />
    </CommunityProvider>
  );
}

function Idea({ id }: { id: string }) {
  const router = useRouter();
  const { me, gate } = useCommunity();
  const idea = useApi<IdeaDetailDto>(`/community/ideas/${id}`);
  const [text, setText] = useState("");
  const { busy, error, run } = useAction();
  const [status, setStatus] = useState<IdeaStatus | null>(null);
  const [note, setNote] = useState("");
  if (idea.loading) return <Loading />;
  const i = idea.data;
  const back = () => router.push("/community?tab=ideas");
  if (!i)
    return (
      <Screen nav>
        <TopBar back="/community?tab=ideas" title="Idea" />
        <ErrorText>{idea.error?.message ?? "This idea isn't available."}</ErrorText>
      </Screen>
    );
  const comment = () => gate(() => void run(async () => (idea.setData(await api<IdeaDetailDto>(`/community/ideas/${id}/comments`, { method: "POST", body: { body: text } })), setText(""))));
  return (
    <Screen nav>
      <TopBar back="/community?tab=ideas" title="Idea" />
      <Card className="mb-6">
        <div className="flex gap-3">
          <VoteButton idea={i} onChange={(x: IdeaDto) => idea.setData({ ...i, ...x })} />
          <div className="min-w-0 flex-1">
            <h1 className="text-[22px] font-extrabold leading-tight text-ink">{i.title}</h1>
            {i.body && <p className="mt-1 whitespace-pre-wrap text-[15px] text-ink">{i.body}</p>}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <StatusPill status={i.status} />
              <Byline author={i.author} at={i.createdAt} />
            </div>
            {i.statusNote && <p className="mt-3 rounded-xl bg-brand-soft px-3 py-2 text-[14px] text-ink"><b>DaveUp:</b> {i.statusNote}</p>}
          </div>
          <ItemMenu kind="idea" id={i.id} mine={i.mine} label={i.title} onGone={back} />
        </div>
        {me?.canSetStatus && (
          <div className="mt-4 border-t border-surface-line pt-4">
            <p className="mb-2 text-[14px] font-semibold text-ink">Status (staff)</p>
            <div className="mb-3 flex flex-wrap gap-2">
              {IDEA_STATUSES.map((s) => (
                <button key={s} type="button" onClick={() => setStatus(s)} className={`min-h-[36px] rounded-full border px-3 text-[13px] font-semibold ${(status ?? i.status) === s ? "border-brand bg-brand-soft text-brand" : "border-surface-line text-ink"}`}>
                  {IDEA_STATUS_LABEL[s]}
                </button>
              ))}
            </div>
            {status && (
              <>
                <Field label="Note for people following it" hint="Optional. The author and everyone who voted are told.">
                  <input className={inputClass} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
                </Field>
                <Button className="!w-auto" disabled={busy} onClick={() => void run(async () => {
                  const x = await api<IdeaDto>(`/staff/community/ideas/${id}/status`, { method: "PUT", body: { status, ...(note.trim() ? { note: note.trim() } : {}) } });
                  idea.setData({ ...i, ...x });
                  setStatus(null);
                  setNote("");
                })}>
                  Set to {IDEA_STATUS_LABEL[status]}
                </Button>
              </>
            )}
          </div>
        )}
      </Card>

      <h2 className="mb-3 text-[18px] font-extrabold text-ink">Comments</h2>
      <form className="mb-4 flex gap-2" onSubmit={(e) => (e.preventDefault(), text.trim() && comment())}>
        <input className={inputClass} maxLength={500} placeholder="Add a comment" aria-label="Comment" value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" className="!w-auto flex-none" disabled={busy || !text.trim()}>
          Post
        </Button>
      </form>
      <ErrorText>{error}</ErrorText>
      {i.commentList.length === 0 ? (
        <p className="text-[15px] text-ink-muted">No comments yet.</p>
      ) : (
        <ul className="space-y-2">
          {i.commentList.map((c) => (
            <li key={c.id} className="flex items-start gap-3 rounded-2xl border border-surface-line px-4 py-3">
              <div className="min-w-0 flex-1">
                <Byline author={c.author} at={c.createdAt} />
                <p className="mt-1 whitespace-pre-wrap break-words text-[15px] text-ink">{c.body}</p>
              </div>
              <ItemMenu kind="comment" id={c.id} mine={c.mine} label="this comment" onGone={() => void idea.reload()} />
            </li>
          ))}
        </ul>
      )}
    </Screen>
  );
}
