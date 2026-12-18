"use client";
// DaveUp Community: everyone on DaveUp helping everyone. Ideas (suggest and
// vote), Help (ask and answer), Chat and What's new. Announcements, the
// library and Contact DaveUp are one tap away.
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { MAX_OPEN_IDEAS, type ChatMessageDto, type CommunityQuestionDto, type IdeaDto, type ReleaseDto } from "@daveup/shared";
import { Byline, CommunityProvider, ItemMenu, StatusPill, useCommunity } from "@/components/community/kit";
import { QuestionRow, ReleaseCard, VoteButton } from "@/components/community/parts";
import { Button, Card, ErrorText, Field, H1, Loading, Pill, Screen, Segmented, Sheet, TopBar, inputClass } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

type Tab = "ideas" | "help" | "chat" | "new";
const TABS: { value: Tab; label: string }[] = [
  { value: "ideas", label: "Ideas" },
  { value: "help", label: "Help" },
  { value: "chat", label: "Chat" },
  { value: "new", label: "What's new" },
];

export default function CommunityPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Community />
    </Suspense>
  );
}

function Community() {
  const { ready } = useGuard("person");
  const params = useSearchParams();
  const router = useRouter();
  const tab = (TABS.find((t) => t.value === params.get("tab"))?.value ?? "ideas") as Tab;
  if (!ready) return <Loading />;
  return (
    <CommunityProvider>
      <Screen nav>
        <TopBar back title="Community" />
        <H1 sub="Everyone on DaveUp helping everyone: suggest ideas, ask and answer questions, and see what's new.">DaveUp Community</H1>
        <div className="no-scrollbar -mx-1 mb-5 flex gap-2 overflow-x-auto px-1">
          {(
            [
              ["/announcements", "Announcements"],
              ["/resources", "Learn"],
              ["/support", "Contact DaveUp"],
            ] as const
          ).map(([href, label]) => (
            <Link key={href} href={href} className="glass-pill flex min-h-[40px] flex-none items-center rounded-full px-4 text-[14px] font-semibold text-ink">
              {label}
            </Link>
          ))}
        </div>
        <Segmented<Tab> value={tab} onChange={(t) => router.replace(`/community?tab=${t}`, { scroll: false })} options={TABS} />
        {tab === "ideas" && <Ideas />}
        {tab === "help" && <Help />}
        {tab === "chat" && <Chat />}
        {tab === "new" && <WhatsNew />}
      </Screen>
    </CommunityProvider>
  );
}

// ---- Ideas ----

function Ideas() {
  const { gate } = useCommunity();
  const [sort, setSort] = useState<"top" | "new">("top");
  const list = useApi<IdeaDto[]>(`/community/ideas?sort=${sort}`);
  const [suggest, setSuggest] = useState(false);
  const replace = (i: IdeaDto) => list.setData((list.data ?? []).map((x) => (x.id === i.id ? i : x)));
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-full border border-surface-line p-1" role="radiogroup" aria-label="Sort ideas">
          {(["top", "new"] as const).map((s) => (
            <button key={s} type="button" role="radio" aria-checked={sort === s} onClick={() => setSort(s)} className={`min-h-[36px] rounded-full px-4 text-[14px] font-semibold ${sort === s ? "bg-brand-soft text-brand" : "text-ink-muted"}`}>
              {s === "top" ? "Top" : "New"}
            </button>
          ))}
        </div>
        <Button className="!w-auto" onClick={() => gate(() => setSuggest(true))}>
          Suggest an idea
        </Button>
      </div>
      <ErrorText>{list.error?.message}</ErrorText>
      {list.loading ? (
        <Loading />
      ) : (list.data ?? []).length === 0 ? (
        <Card tone="soft">
          <p className="text-[15px] text-ink">No ideas yet. What should DaveUp add?</p>
        </Card>
      ) : (
        <div className="space-y-3">
          {list.data!.map((i) => (
            <Card key={i.id}>
              <div className="flex gap-3">
                <VoteButton idea={i} onChange={replace} />
                <Link href={`/community/ideas/${i.id}`} className="min-w-0 flex-1">
                  <p className="text-[16px] font-bold text-ink">{i.title}</p>
                  {i.body && <p className="mt-0.5 line-clamp-2 text-[14px] text-ink-muted">{i.body}</p>}
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-ink-muted">
                    <StatusPill status={i.status} />
                    <span>
                      {i.comments} {i.comments === 1 ? "comment" : "comments"}
                    </span>
                  </div>
                </Link>
                <ItemMenu kind="idea" id={i.id} mine={i.mine} label={i.title} onGone={() => void list.reload()} />
              </div>
            </Card>
          ))}
        </div>
      )}
      {suggest && <SuggestSheet onClose={() => setSuggest(false)} onPosted={(id) => (setSuggest(false), void list.reload(), id)} />}
    </>
  );
}

function SuggestSheet({ onClose, onPosted }: { onClose: () => void; onPosted: (id: string) => void }) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [similar, setSimilar] = useState<IdeaDto[]>([]);
  const { busy, error, run } = useAction();
  useEffect(() => {
    if (title.trim().length < 4) return setSimilar([]);
    const t = setTimeout(() => void api<IdeaDto[]>(`/community/ideas?q=${encodeURIComponent(title.trim())}`).then((l) => setSimilar(l.slice(0, 3))).catch(() => undefined), 350);
    return () => clearTimeout(t);
  }, [title]);
  return (
    <Sheet title="Suggest an idea" onClose={onClose}>
      <Field label="Short title" hint={`${title.length}/70`}>
        <input className={inputClass} maxLength={70} placeholder="What should DaveUp add?" value={title} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      {similar.length > 0 && (
        <div className="mb-4">
          <p className="mb-2 text-[14px] font-semibold text-ink">Similar ideas. Vote instead?</p>
          <div className="space-y-2">
            {similar.map((i) => (
              <button key={i.id} type="button" onClick={() => router.push(`/community/ideas/${i.id}`)} className="flex w-full items-center justify-between gap-3 rounded-2xl border border-surface-line px-4 py-3 text-left">
                <span className="text-[15px] font-semibold text-ink">{i.title}</span>
                <span className="flex-none text-[13px] text-ink-muted">{i.votes} votes</span>
              </button>
            ))}
          </div>
        </div>
      )}
      <Field label="Details" hint="How would it help you? Optional.">
        <textarea className={inputClass} rows={4} maxLength={300} value={body} onChange={(e) => setBody(e.target.value)} />
      </Field>
      <p className="mb-3 text-[13px] text-ink-muted">You can have {MAX_OPEN_IDEAS} ideas waiting for review at a time.</p>
      <ErrorText>{error}</ErrorText>
      <Button full disabled={busy || title.trim().length < 4} onClick={() => void run(async () => onPosted((await api<IdeaDto>("/community/ideas", { method: "POST", body: { title, body } })).id))}>
        Post idea
      </Button>
    </Sheet>
  );
}

// ---- Help ----

function Help() {
  const { gate } = useCommunity();
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [ask, setAsk] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setQuery(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const list = useApi<CommunityQuestionDto[]>(`/community/questions${query ? `?q=${encodeURIComponent(query)}` : ""}`);
  return (
    <>
      <div className="mb-4 flex gap-2">
        <input type="search" className={inputClass} placeholder="Search questions" aria-label="Search questions" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button className="!w-auto flex-none" onClick={() => gate(() => setAsk(true))}>
          Ask
        </Button>
      </div>
      <ErrorText>{list.error?.message}</ErrorText>
      {list.loading ? (
        <Loading />
      ) : (list.data ?? []).length === 0 ? (
        <Card tone="soft">
          <p className="mb-3 text-[15px] text-ink">{query ? "No matches. Try other words, or ask the community." : "No questions yet."}</p>
          <Button className="!w-auto" onClick={() => gate(() => setAsk(true))}>
            Ask a question
          </Button>
        </Card>
      ) : (
        <div className="space-y-3">
          {list.data!.map((x) => (
            <QuestionRow key={x.id} q={x} />
          ))}
        </div>
      )}
      {ask && <AskSheet onClose={() => setAsk(false)} />}
    </>
  );
}

function AskSheet({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [similar, setSimilar] = useState<CommunityQuestionDto[]>([]);
  const { busy, error, run } = useAction();
  useEffect(() => {
    if (title.trim().length < 4) return setSimilar([]);
    const t = setTimeout(() => void api<CommunityQuestionDto[]>(`/community/questions?solved=true&q=${encodeURIComponent(title.trim())}`).then((l) => setSimilar(l.slice(0, 3))).catch(() => undefined), 350);
    return () => clearTimeout(t);
  }, [title]);
  return (
    <Sheet title="Ask the community" onClose={onClose}>
      <Field label="Your question" hint={`${title.length}/90`}>
        <input className={inputClass} maxLength={90} placeholder="What isn't working?" value={title} onChange={(e) => setTitle(e.target.value)} />
      </Field>
      {similar.length > 0 && (
        <div className="mb-4">
          <p className="mb-2 text-[14px] font-semibold text-ink">Already solved. Does this help?</p>
          <div className="space-y-2">
            {similar.map((s) => (
              <button key={s.id} type="button" onClick={() => router.push(`/community/help/${s.id}`)} className="flex w-full items-center justify-between gap-3 rounded-2xl border border-surface-line px-4 py-3 text-left">
                <span className="text-[15px] font-semibold text-ink">{s.title}</span>
                <Pill tone="green">Solved</Pill>
              </button>
            ))}
          </div>
        </div>
      )}
      <Field label="Details" hint="Optional. Don't include private details.">
        <textarea className={inputClass} rows={3} maxLength={300} value={body} onChange={(e) => setBody(e.target.value)} />
      </Field>
      <p className="mb-3 text-[13px] text-ink-muted">For account access, a safety concern or a data request, use Contact DaveUp instead.</p>
      <ErrorText>{error}</ErrorText>
      <Button full disabled={busy || title.trim().length < 6} onClick={() => void run(async () => router.push(`/community/help/${(await api<CommunityQuestionDto>("/community/questions", { method: "POST", body: { title, body } })).id}`))}>
        Post question
      </Button>
    </Sheet>
  );
}

// ---- Chat ----

function Chat() {
  const { gate } = useCommunity();
  const list = useApi<ChatMessageDto[]>("/community/chat");
  const [text, setText] = useState("");
  const { busy, error, run } = useAction();
  // New messages every few seconds while the chat is open.
  useEffect(() => {
    const t = setInterval(() => document.visibilityState === "visible" && void list.reload(), 8000);
    return () => clearInterval(t);
  }, [list]);
  const send = () =>
    gate(() =>
      void run(async () => {
        list.setData(await api<ChatMessageDto[]>("/community/chat", { method: "POST", body: { body: text } }));
        setText("");
      }),
    );
  const messages = [...(list.data ?? [])].reverse();
  return (
    <>
      <Card tone="soft" className="mb-4">
        <p className="text-[14px] text-ink">
          <b>Community rules:</b> be kind, no private details, no ads or spam. DaveUp moderators look after this chat.
        </p>
      </Card>
      <form className="mb-2 flex gap-2" onSubmit={(e) => (e.preventDefault(), text.trim() && send())}>
        <input className={inputClass} maxLength={400} placeholder="Say something kind" aria-label="Message" value={text} onChange={(e) => setText(e.target.value)} />
        <Button type="submit" className="!w-auto flex-none" disabled={busy || !text.trim()}>
          Send
        </Button>
      </form>
      <ErrorText>{error ?? list.error?.message}</ErrorText>
      {list.loading ? (
        <Loading />
      ) : messages.length === 0 ? (
        <p className="mt-4 text-[15px] text-ink-muted">Nobody has said anything yet. Say hello.</p>
      ) : (
        <ul className="mt-4 space-y-2">
          {messages.map((m) => (
            <li key={m.id} className="flex items-start gap-3 rounded-2xl border border-surface-line px-4 py-3">
              <div className="min-w-0 flex-1">
                <Byline author={m.author} at={m.createdAt} />
                <p className="mt-1 whitespace-pre-wrap break-words text-[15px] text-ink">{m.body}</p>
              </div>
              <ItemMenu kind="chat" id={m.id} mine={m.mine} label="this message" onGone={() => void list.reload()} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

// ---- What's new ----

function WhatsNew() {
  const list = useApi<ReleaseDto[]>("/community/releases");
  if (list.loading) return <Loading />;
  return (list.data ?? []).length === 0 ? (
    <Card tone="soft">
      <p className="text-[15px] text-ink">Release notes from the DaveUp team appear here.</p>
    </Card>
  ) : (
    <div className="space-y-3">
      {list.data!.map((r) => (
        <ReleaseCard key={r.id} r={r} />
      ))}
    </div>
  );
}
