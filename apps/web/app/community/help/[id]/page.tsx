"use client";
// One Community question: answers, the solution the asker picked, answers
// DaveUp verified, and for support staff, answering as DaveUp.
import { useRouter } from "next/navigation";
import { use, useState } from "react";
import type { CommunityQuestionDetailDto } from "@daveup/shared";
import { Byline, CommunityProvider, ItemMenu, useCommunity } from "@/components/community/kit";
import { Button, Card, ErrorText, Loading, Pill, Screen, TopBar, inputClass } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

export default function QuestionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { ready } = useGuard("person");
  if (!ready) return <Loading />;
  return (
    <CommunityProvider>
      <Question id={id} />
    </CommunityProvider>
  );
}

function Question({ id }: { id: string }) {
  const router = useRouter();
  const { me, gate } = useCommunity();
  const q = useApi<CommunityQuestionDetailDto>(`/community/questions/${id}`);
  const [text, setText] = useState("");
  const [asStaff, setAsStaff] = useState(true);
  const { busy, error, run } = useAction();
  if (q.loading) return <Loading />;
  const d = q.data;
  if (!d)
    return (
      <Screen nav>
        <TopBar back="/community?tab=help" title="Question" />
        <ErrorText>{q.error?.message ?? "This question isn't available."}</ErrorText>
      </Screen>
    );
  const staffAnswer = !!me?.canAnswerAsStaff && asStaff;
  const answer = () => {
    const go = () => void run(async () => (q.setData(await api<CommunityQuestionDetailDto>(`/community/questions/${id}/answers`, { method: "POST", body: { body: text, asStaff: staffAnswer } })), setText("")));
    if (staffAnswer) go();
    else gate(go);
  };
  const put = (path: string, body: unknown) => void run(async () => q.setData(await api<CommunityQuestionDetailDto>(path, { method: "PUT", body })));
  const canPick = d.mine || !!me?.canAnswerAsStaff;
  return (
    <Screen nav>
      <TopBar back="/community?tab=help" title="Question" />
      <Card className="mb-6">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[22px] font-extrabold leading-tight text-ink">{d.title}</h1>
              {d.solved && <Pill tone="green">Solved</Pill>}
            </div>
            {d.body && <p className="mt-1 whitespace-pre-wrap text-[15px] text-ink">{d.body}</p>}
            <div className="mt-3">
              <Byline author={d.author} at={d.createdAt} />
            </div>
          </div>
          <ItemMenu kind="question" id={d.id} mine={d.mine} label={d.title} onGone={() => router.push("/community?tab=help")} />
        </div>
      </Card>

      <h2 className="mb-3 text-[18px] font-extrabold text-ink">
        {d.answerList.length} {d.answerList.length === 1 ? "answer" : "answers"}
      </h2>
      <ErrorText>{error}</ErrorText>
      <div className="mb-6 space-y-3">
        {d.answerList.map((a) => (
          <Card key={a.id} className={a.solution ? "!border-ok" : ""}>
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex flex-wrap gap-2">
                  {a.solution && <Pill tone="green">Solved it</Pill>}
                  {a.verified && <Pill tone="green">Verified by DaveUp</Pill>}
                </div>
                <p className="whitespace-pre-wrap break-words text-[15px] text-ink">{a.body}</p>
                <div className="mt-2">
                  <Byline author={a.author} at={a.createdAt} />
                </div>
              </div>
              <ItemMenu kind="answer" id={a.id} mine={a.mine} label="this answer" onGone={() => void q.reload()} />
            </div>
            {(canPick || me?.canAnswerAsStaff) && (
              <div className="mt-3 flex flex-wrap gap-2">
                {canPick && (
                  <Button variant="secondary" className="!min-h-[38px] !w-auto !text-[14px]" disabled={busy} onClick={() => put(`/community/answers/${a.id}/solution`, { on: !a.solution })}>
                    {a.solution ? "Not the solution" : "This solved it"}
                  </Button>
                )}
                {me?.canAnswerAsStaff && !a.author?.staff && (
                  <Button variant="secondary" className="!min-h-[38px] !w-auto !text-[14px]" disabled={busy} onClick={() => put(`/staff/community/answers/${a.id}/verified`, { verified: !a.verified })}>
                    {a.verified ? "Remove DaveUp verification" : "Verify (staff)"}
                  </Button>
                )}
              </div>
            )}
          </Card>
        ))}
      </div>

      <h2 className="mb-2 text-[18px] font-extrabold text-ink">Your answer</h2>
      <textarea className={`${inputClass} mb-2`} rows={4} maxLength={800} placeholder="Share what worked for you. Don't include private details." aria-label="Your answer" value={text} onChange={(e) => setText(e.target.value)} />
      {me?.canAnswerAsStaff && (
        <label className="mb-3 flex items-center gap-3 text-[15px] text-ink">
          <input type="checkbox" className="h-4 w-4 accent-brand" checked={asStaff} onChange={(e) => setAsStaff(e.target.checked)} />
          Answer as DaveUp Support (shows as verified)
        </label>
      )}
      <Button className="!w-auto" disabled={busy || !text.trim()} onClick={answer}>
        Post answer
      </Button>
    </Screen>
  );
}
