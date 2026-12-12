"use client";
import { use, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AREAS,
  ASSESSMENT_INTRO,
  DOMAIN_LABEL,
  SCALE,
  getArea,
  isAnswerComplete,
  itemsFor,
  type AssessmentDetailDto,
  type AssessmentSummaryDto,
} from "@daveup/shared";
import { Button, Card, ErrorText, H1, LinkButton, Loading, Screen, TopBar } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { useGuard, useSession } from "@/lib/session";
import { firstName } from "@/lib/labels";

type Draft = { value: number | null; noOccasion: boolean; evidence: string };

export default function AssessmentFlow({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { ready } = useGuard();
  const { reload: reloadSession } = useSession();
  const detail = useApi<AssessmentDetailDto>(ready ? `/assessments/${id}` : null);
  const { busy, error, setError, run } = useAction();

  const [answers, setAnswers] = useState<Record<string, Draft>>({});
  // Full assessments run as 12 rounds of 5 (one per area); monthly checks as 12 questions.
  const [index, setIndex] = useState<number | "intro" | "review" | "rounds" | { roundDone: number } | null>(null);
  const [showEvidence, setShowEvidence] = useState(false);

  // Keyboard shortcuts on the question screen (desktop): 0 to 4, N, Enter.
  const keyHandler = useRef<((e: KeyboardEvent) => void) | null>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyHandler.current?.(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const a = detail.data;
  const questions = useMemo(() => (a ? itemsFor(a.version, { kind: a.kind, itemIndex: a.itemIndex, round: a.checkRound }) : []), [a]);
  // A monthly check asks one question per area; the full assessment asks five.
  const perArea = a?.kind === "check" ? 1 : 5;
  const isCheck = a?.kind === "check";

  // First load: seed local answers and jump to the first unanswered question.
  useEffect(() => {
    if (!a || index !== null) return;
    const seeded: Record<string, Draft> = {};
    for (const x of a.answers) seeded[x.itemId] = { value: x.value, noOccasion: x.noOccasion, evidence: x.evidence ?? "" };
    setAnswers(seeded);
    if (a.status === "submitted") return setIndex("review");
    if (a.answers.length === 0) return setIndex("intro");
    const next = questions.findIndex((q) => !seeded[q.id] || !isAnswerComplete(seeded[q.id]!));
    if (next === -1) return setIndex("review");
    setIndex(a.kind === "check" ? next : "rounds");
  }, [a, index, questions]);

  keyHandler.current = null;

  if (!ready || detail.loading || index === null) {
    if (detail.error)
      return (
        <Screen narrow>
          <TopBar back="/assessments" />
          <ErrorText>{detail.error.message}</ErrorText>
        </Screen>
      );
    return <Loading />;
  }
  if (!a) return <Loading />;

  const aboutSelf = a.version === "B";
  const subjectFirst = firstName(a.subject.fullName);
  const done = new Set(Object.entries(answers).filter(([, d]) => isAnswerComplete(d)).map(([k]) => k));
  const firstOpenIn = (area: number) => {
    const open = questions.findIndex((q) => q.area === area && !done.has(q.id));
    return open === -1 ? questions.findIndex((q) => q.area === area) : open;
  };

  if (index === "intro") {
    return (
      <Screen narrow>
        <TopBar back="/assessments" title={aboutSelf ? "About you" : `About them: ${a.subject.fullName}`} />
        <H1 sub={ASSESSMENT_INTRO.purpose}>
          {isCheck ? (aboutSelf ? "Your monthly check" : `Monthly check about ${subjectFirst}`) : a.cycleNumber ? (aboutSelf ? "Your full assessment" : `Full assessment about ${subjectFirst}`) : aboutSelf ? "Your baseline assessment" : `Your view of ${subjectFirst}`}
        </H1>
        <div className="md:grid md:grid-cols-2 md:gap-4">
          <Card tone="soft" className="mb-4">
            <p className="text-[13px] font-bold uppercase tracking-wider text-brand-dark">Important</p>
            <p className="mt-1 text-[15px] text-ink">{ASSESSMENT_INTRO.important}</p>
          </Card>
          <Card className="mb-6">
            <ul className="list-disc space-y-1.5 pl-5 text-[15px] text-ink">
              <li>{ASSESSMENT_INTRO.window}</li>
              <li>{isCheck ? "12 questions, one from each area, about 4 minutes." : "60 questions, 5 in each of 12 areas."} Your progress saves as you go.</li>
              <li>Each question is tagged Priest (your walk with God) or King (your work and impact in the world). You get a score for each, never one overall grade.</li>
              <li>Choose &ldquo;No occasion yet&rdquo; when there has been no opportunity. It does not count against you.</li>
              <li>{aboutSelf ? "Your discipler answers about you separately." : `${subjectFirst} answers about themselves separately.`} You see the comparison together once you have both finished.</li>
            </ul>
          </Card>
        </div>
        <Button onClick={() => setIndex(isCheck ? 0 : "rounds")}>{isCheck ? "Start the check" : "See the 12 rounds"}</Button>
      </Screen>
    );
  }

  const roundDoneCount = AREAS.filter((x) => questions.filter((y) => y.area === x.number).every((y) => done.has(y.id))).length;
  const nextRound = AREAS.find((x) => questions.some((y) => y.area === x.number && !done.has(y.id)));

  // The 12 rounds (N design 184).
  if (index === "rounds") {
    const left = 12 - roundDoneCount;
    const startRound = (area: number) => setIndex(firstOpenIn(area));
    return (
      <Screen narrow>
        <TopBar back="/assessments" title={aboutSelf ? "Your assessment" : `About ${subjectFirst}`} />
        <h1 className="font-display text-[36px] font-extrabold leading-tight tracking-tight text-ink">12 short rounds</h1>
        <p className="mt-1 text-[16px] text-ink-muted">Five questions each, about 2 minutes. Do one or do several. Your progress is saved after every question.</p>

        <div className="mt-5 rounded-2xl glass-card p-5">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-[20px] font-extrabold text-ink">
              {roundDoneCount} of 12 rounds done
            </p>
            {left > 0 && <p className="text-[14px] text-ink-muted">About {left * 2} minutes left</p>}
          </div>
          <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-surface-line">
            <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${(roundDoneCount / 12) * 100}%` }} />
          </div>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2.5 sm:grid-cols-4">
          {AREAS.map((x) => {
            const n = questions.filter((y) => y.area === x.number && done.has(y.id)).length;
            const complete = n === perArea;
            const current = nextRound?.number === x.number;
            return (
              <button
                key={x.number}
                onClick={() => startRound(x.number)}
                className={`flex min-h-[104px] flex-col items-center justify-center gap-1 rounded-2xl border p-2 text-center transition-colors ${
                  complete ? "border-transparent bg-ok-soft text-ok" : current ? "border-2 border-brand bg-card text-brand" : "border-surface-line bg-card text-ink-muted hover:border-brand-line"
                }`}
              >
                <span className="text-[18px] font-extrabold">{complete ? "✓" : x.number}</span>
                <span className="text-[13px] font-bold leading-tight">{x.name.length > 26 ? x.shortName : x.name}</span>
                {n > 0 && !complete && <span className="text-[11px]">{n} of 5</span>}
              </button>
            );
          })}
        </div>

        {left > 0 && (
          <div className="mt-4 rounded-2xl border-2 border-brand-line bg-brand-soft p-5">
            <p className="text-[13px] font-extrabold tracking-[0.12em] text-brand">SUGGESTED PACE</p>
            <p className="mt-1 text-[16px] text-ink">
              Three rounds today, the rest this week.{" "}
              {aboutSelf ? "Your relationship with your discipler starts when all 12 are done and they have finished theirs." : `Your relationship with ${subjectFirst} starts when you have both finished.`}
            </p>
          </div>
        )}

        <div className="mt-6">
          {nextRound ? (
            <Button full onClick={() => startRound(nextRound.number)}>
              {roundDoneCount === 0 ? "Start round 1" : `Continue with round ${nextRound.number}`}
            </Button>
          ) : (
            <Button full onClick={() => setIndex("review")}>
              Review and submit
            </Button>
          )}
        </div>
      </Screen>
    );
  }

  // A round is finished (N design 191).
  if (typeof index === "object" && index !== null && "roundDone" in index) {
    const area = getArea(index.roundDone);
    const items = questions.filter((y) => y.area === area.number);
    const scored = items.map((y) => ({ y, d: answers[y.id] })).filter((x) => x.d && !x.d.noOccasion && x.d.value !== null);
    const best = [...scored].sort((m, n) => n.d!.value! - m.d!.value!)[0];
    const grow = [...scored].sort((m, n) => m.d!.value! - n.d!.value!)[0];
    const r = 52;
    const c = 2 * Math.PI * r;
    return (
      <Screen narrow>
        <TopBar back="/assessments" title={`Round ${area.number} done`} />
        <div className="mx-auto mt-2 h-40 w-40">
          <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90" aria-hidden>
            <circle cx="60" cy="60" r={r} fill="none" stroke="currentColor" strokeWidth="10" className="text-surface-line" />
            <circle cx="60" cy="60" r={r} fill="none" stroke="currentColor" strokeWidth="10" strokeLinecap="round" className="text-brand" strokeDasharray={`${(roundDoneCount / 12) * c} ${c}`} />
          </svg>
        </div>
        <p className="-mt-28 mb-16 text-center">
          <span className="block font-display text-[44px] font-extrabold leading-none text-ink">{roundDoneCount}</span>
          <span className="text-[15px] font-semibold text-ink-muted">of 12</span>
        </p>
        <h1 className="text-center font-display text-[30px] font-extrabold leading-tight tracking-tight text-ink">{area.name}</h1>
        <p className="mx-auto mt-3 w-fit rounded-2xl bg-ok-soft px-3 py-1 text-[14px] font-bold text-ok">Round complete</p>

        {best && (
          <div className="mt-6 rounded-2xl glass-card p-5">
            <p className="text-[13px] font-extrabold tracking-[0.12em] text-brand">WHAT STOOD OUT</p>
            <p className="mt-2 text-[16px] text-ink">
              Strongest here: &ldquo;{best.y.text}&rdquo;
            </p>
            {grow && grow.y.id !== best.y.id && grow.d!.value! < best.d!.value! && (
              <p className="mt-2 text-[16px] text-ink">
                A next step: pick one small way to grow in &ldquo;{grow.y.text}&rdquo; this week.
              </p>
            )}
          </div>
        )}
        <div className="mt-4 rounded-2xl border-2 border-brand-line bg-brand-soft p-5">
          <p className="text-[16px] text-ink">{nextRound ? "Your full picture across the twelve areas opens when all 12 rounds are done." : "That was the last round. Review your answers and submit."}</p>
        </div>

        <div className="mt-8 space-y-3">
          {nextRound ? (
            <>
              <Button full onClick={() => setIndex(firstOpenIn(nextRound.number))}>
                Next: round {nextRound.number}, {nextRound.name}
              </Button>
              <Button full variant="secondary" onClick={() => router.push("/home")}>
                Continue tomorrow
              </Button>
            </>
          ) : (
            <Button full onClick={() => setIndex("review")}>
              Review and submit
            </Button>
          )}
        </div>
      </Screen>
    );
  }

  if (index === "review" && a.status === "submitted" && !isCheck) {
    return (
      <Screen narrow>
        <TopBar back="/assessments" title={a.cycleNumber ? "Full assessment" : "Starting point"} />
        <div className="mx-auto mt-4 flex h-40 w-40 items-center justify-center rounded-full border-[10px] border-brand-soft">
          <svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" className="text-ok" aria-hidden>
            <path d="M20 6L9 17l-5-5" />
          </svg>
        </div>
        <h1 className="mt-6 text-center font-display text-[32px] font-extrabold tracking-tight text-ink">All 12 rounds done</h1>
        <p className="mx-auto mt-2 max-w-md text-center text-[16px] text-ink-muted">
          {aboutSelf ? "Your starting point is saved. The comparison opens when your discipler has finished their view of you too." : `Your view of ${subjectFirst} is saved. The comparison opens when ${subjectFirst} has finished too.`}
        </p>
        <div className="mt-6 flex items-center justify-between rounded-2xl glass-card p-5">
          <span className="text-[16px] text-ink">
            {done.size} of {questions.length} answered
          </span>
          <span className="text-[16px] font-bold text-ok">Submitted</span>
        </div>
        <div className="mt-8 space-y-3">
          {a.relationshipId && (
            <LinkButton href={`/relationships/${a.relationshipId}`} full>
              See what happens next
            </LinkButton>
          )}
          <LinkButton href="/home" variant="secondary" full>
            Go to Home
          </LinkButton>
        </div>
      </Screen>
    );
  }

  if (index === "review") {
    const submitted = a.status === "submitted";
    const submit = () =>
      run(async () => {
        await api<AssessmentSummaryDto>(`/assessments/${id}/submit`, { method: "POST" });
        await reloadSession();
        await detail.reload();
      });
    return (
      <Screen narrow>
        <TopBar back="/assessments" title={submitted ? "Submitted" : "Review"} />
        <H1 sub={submitted ? `Results are revealed when ${aboutSelf ? "your discipler has" : `${subjectFirst} has`} finished too.` : "Check every area is complete, then submit. You cannot change answers after submitting."}>
          {submitted ? "Thank you. Your assessment is in." : "Ready to submit?"}
        </H1>
        <Card className="mb-6">
          <div className="divide-y divide-surface-line md:grid md:grid-cols-2 md:gap-x-8 md:divide-y-0">
            {AREAS.map((area) => {
              const n = questions.filter((q) => q.area === area.number && done.has(q.id)).length;
              return (
                <button
                  key={area.number}
                  disabled={submitted}
                  onClick={() => setIndex(firstOpenIn(area.number))}
                  className="flex w-full items-center justify-between gap-3 py-3 text-left md:border-b md:border-surface-line"
                >
                  <span className="text-[15px] text-ink">
                    {area.number}. {area.name}
                  </span>
                  <span className={`shrink-0 text-[14px] font-semibold ${n === perArea ? "text-ok" : "text-brand"}`}>{n === perArea ? "Complete" : `${n} of ${perArea}`}</span>
                </button>
              );
            })}
          </div>
        </Card>
        <ErrorText>{error}</ErrorText>
        {submitted ? (
          <LinkButton href="/home">Back to home</LinkButton>
        ) : (
          <Button disabled={busy || done.size < questions.length} onClick={submit}>
            {busy ? "Submitting…" : done.size < questions.length ? `${questions.length - done.size} questions left` : "Submit"}
          </Button>
        )}
      </Screen>
    );
  }

  const q = questions[index]!;
  const area = getArea(q.area);
  const draft = answers[q.id] ?? { value: null, noOccasion: false, evidence: "" };
  const setDraft = (d: Partial<Draft>) => {
    setError(null);
    setAnswers((prev) => ({ ...prev, [q.id]: { ...draft, ...d } }));
  };
  const canNext = isAnswerComplete(draft);
  const goBack = () => {
    setShowEvidence(false);
    if (!isCheck) {
      const prev = index - 1;
      return setIndex(prev >= 0 && questions[prev]!.area === q.area ? prev : "rounds");
    }
    setIndex(index === 0 ? "intro" : index - 1);
  };

  const saveAndNext = () =>
    run(async () => {
      await api(`/assessments/${id}/answers/${q.id}`, {
        method: "PUT",
        body: { value: draft.noOccasion ? null : draft.value, noOccasion: draft.noOccasion, evidence: draft.evidence.trim() || undefined },
      });
      setShowEvidence(false);
      const open = (x: { id: string }) => x.id !== q.id && !done.has(x.id);
      // Rounds: carry on inside this round; when its five are answered, show the round result.
      if (!isCheck) {
        const inRound = questions.findIndex((x) => x.area === q.area && open(x));
        if (inRound !== -1) return setIndex(inRound);
        return setIndex({ roundDone: q.area });
      }
      // Go to the next unanswered question after this one, then any earlier gap, then review.
      const after = questions.findIndex((x, i) => i > index && open(x));
      const anywhere = questions.findIndex(open);
      setIndex(after !== -1 ? after : anywhere !== -1 ? anywhere : "review");
    });

  keyHandler.current = (e) => {
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT") || e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^[0-4]$/.test(e.key)) setDraft({ value: Number(e.key), noOccasion: false });
    else if (e.key === "n" || e.key === "N") setDraft({ noOccasion: true, value: null });
    else if (e.key === "Enter" && canNext && !busy) {
      e.preventDefault();
      void saveAndNext();
    }
  };

  const areasComplete = AREAS.filter((x) => questions.filter((y) => y.area === x.number).every((y) => done.has(y.id))).length;
  const testLabel = aboutSelf ? "About you" : `About them: ${a.subject.fullName}`;

  return (
    <Screen>
      <div className="lg:grid lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-8 xl:grid-cols-[240px_minmax(0,1fr)_300px]">
        {/* Desktop: all 12 areas, jump to any. */}
        <nav aria-label="Areas" className="hidden lg:block">
          <div className="sticky top-24 rounded-card glass-card p-3">
            {AREAS.map((x) => {
              const items = questions.filter((y) => y.area === x.number);
              const n = items.filter((y) => done.has(y.id)).length;
              const current = x.number === q.area;
              return (
                <button
                  key={x.number}
                  onClick={() => (setShowEvidence(false), setIndex(firstOpenIn(x.number)))}
                  aria-current={current ? "step" : undefined}
                  className={`flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left ${current ? "bg-brand-soft" : "hover:bg-surface"}`}
                >
                  <span
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-bold ${
                      current ? "bg-brand text-on-brand" : n === perArea ? "bg-ok-soft text-ok" : "bg-surface text-ink-muted"
                    }`}
                  >
                    {n === perArea && !current ? "✓" : x.number}
                  </span>
                  <span className={`min-w-0 flex-1 text-[14px] leading-snug ${current ? "font-bold text-ink" : "text-ink"}`}>{x.name}</span>
                  {n > 0 && n < perArea && <span className="text-[12px] text-ink-muted">{n}/{perArea}</span>}
                </button>
              );
            })}
          </div>
        </nav>

        <div className="min-w-0">
          {/* Mobile header */}
          <div className="mb-3 flex items-center gap-3 lg:hidden">
            <button aria-label="Back" onClick={goBack} className="flex h-11 w-11 items-center justify-center rounded-full glass-card">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M15 18l-6-6 6-6" /></svg>
            </button>
            <p className="flex-1 truncate text-center text-[15px] font-semibold text-ink">{isCheck ? (aboutSelf ? "About you" : `About ${a.subject.fullName}`) : `Round ${q.area} of 12`}</p>
            <p className="w-11 text-right text-[14px] text-ink-muted">{isCheck ? `${q.area}/12` : `${q.index} of 5`}</p>
          </div>
          {isCheck ? (
            <div className="mb-6 flex gap-1 lg:hidden" aria-label={`Area ${q.area} of 12`}>
              {AREAS.map((x) => {
                const complete = questions.filter((y) => y.area === x.number).every((y) => done.has(y.id));
                return <span key={x.number} className={`h-1.5 flex-1 rounded-full ${x.number === q.area ? "bg-brand" : complete ? "bg-brand/40" : "bg-surface-line"}`} />;
              })}
            </div>
          ) : (
            <div className="mb-6 flex gap-1.5" aria-label={`Question ${q.index} of 5 in round ${q.area}`}>
              {questions
                .filter((y) => y.area === q.area)
                .map((y) => (
                  <span key={y.id} className={`h-1.5 flex-1 rounded-full ${y.id === q.id ? "bg-ink-muted" : done.has(y.id) ? "bg-brand" : "bg-surface-line"}`} />
                ))}
            </div>
          )}

          {/* Desktop header */}
          <div className="mb-5 hidden items-center justify-between gap-4 lg:flex">
            <p className="text-[14px] text-ink-muted">
              Area {q.area} of 12 · {isCheck ? "Monthly check" : `Question ${q.index} of 5`} · {testLabel}
            </p>
            <button onClick={() => router.push("/assessments")} className="rounded-xl px-3 py-2 text-[14px] font-semibold text-ink-muted hover:bg-card hover:text-ink">
              Save and exit
            </button>
          </div>

          <div className="mb-4 flex items-center gap-3">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-soft text-[18px] font-extrabold text-brand">{q.area}</span>
            <div>
              <p className="text-[20px] font-extrabold leading-tight text-ink md:text-[24px]">{area.name}</p>
              <p className="text-[14px] text-ink-muted lg:hidden">
                {isCheck ? "Monthly check" : `Question ${q.index} of 5`} · {aboutSelf ? "about yourself" : `your view of ${subjectFirst}`}
              </p>
            </div>
          </div>

          <Card className="mb-4 md:p-6">
            <span
              className={`mb-2 inline-block rounded-full px-2.5 py-0.5 text-[12px] font-bold uppercase tracking-wider ${q.domain === "priest" ? "bg-brand-soft text-brand" : "bg-sky-100 text-sky-700"}`}
            >
              {DOMAIN_LABEL[q.domain].name}
            </span>
            <p className="text-[19px] font-semibold leading-snug text-ink md:text-[21px]">{q.text}</p>
          </Card>

          {/* Slide to answer (N design 187): five points on one line, 0 to 4. */}
          <div className="mb-3 rounded-2xl glass-card px-3 pb-4 pt-6" role="radiogroup" aria-label="How often">
            <div className="relative">
              <div className="absolute left-[10%] right-[10%] top-[18px] h-2 rounded-full bg-surface-line" aria-hidden />
              <div
                className="absolute left-[10%] top-[18px] h-2 rounded-full bg-brand transition-[width]"
                style={{ width: `${draft.noOccasion || draft.value === null ? 0 : draft.value * 20}%` }}
                aria-hidden
              />
              <div className="relative grid grid-cols-5">
                {[...SCALE].reverse().map((sc) => {
                  const on = !draft.noOccasion && draft.value === sc.value;
                  return (
                    <button
                      key={sc.value}
                      role="radio"
                      aria-checked={on}
                      aria-label={`${sc.value}: ${sc.label}`}
                      title={sc.meaning}
                      onClick={() => setDraft({ value: sc.value, noOccasion: false })}
                      className="group flex flex-col items-center gap-2"
                    >
                      <span
                        className={`flex items-center justify-center rounded-full font-extrabold transition-all ${
                          on ? "h-11 w-11 bg-brand text-[17px] text-on-brand shadow-[0_0_0_6px_rgba(1,253,255,.15)]" : "mt-1.5 h-8 w-8 bg-brand-soft text-[0px] group-hover:bg-brand-line"
                        }`}
                      >
                        {sc.value}
                      </span>
                      <span className={`text-center text-[13px] font-semibold leading-tight ${on ? "text-brand" : "text-ink-muted"}`}>{sc.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="mb-4 grid grid-cols-2 gap-3">
            <button
              onClick={() => setDraft({ noOccasion: !draft.noOccasion, value: null })}
              aria-pressed={draft.noOccasion}
              className={`min-h-[48px] rounded-2xl border border-dashed text-[15px] font-semibold ${draft.noOccasion ? "border-brand bg-brand-soft text-brand" : "border-surface-line bg-card text-ink hover:border-ink-faint"}`}
            >
              No occasion yet
            </button>
            <button onClick={() => setShowEvidence((v) => !v)} className="min-h-[48px] rounded-2xl glass-card text-[15px] font-semibold text-ink hover:border-ink-faint">
              {draft.evidence ? "Edit evidence" : "Add evidence"}
            </button>
          </div>

          {(showEvidence || (draft.value === 4 && !draft.noOccasion)) && (
            <textarea
              className="mb-4 w-full rounded-2xl glass-card p-3 text-[15px] outline-none focus:border-brand"
              rows={3}
              maxLength={1000}
              placeholder={draft.value === 4 ? "Consistently: give one concrete example you can point to." : "A concrete example (optional). Only you can see this."}
              value={draft.evidence}
              onChange={(e) => setDraft({ evidence: e.target.value })}
            />
          )}

          <p className="mb-4 text-[14px] text-ink-muted">
            {aboutSelf ? "Your discipler answers about you separately." : `${subjectFirst} answers about themselves separately.`} You both see the comparison once you have each finished.
          </p>
          <ErrorText>{error}</ErrorText>

          <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
            <Button variant="secondary" onClick={goBack} className="hidden lg:block">
              Back
            </Button>
            <Button disabled={!canNext || busy} onClick={saveAndNext}>
              {busy ? "Saving…" : "Next"}
            </Button>
            <p className="hidden text-[13px] text-ink-faint lg:ml-auto lg:block xl:hidden">Keys: 0 to 4 to answer, N for no occasion, Enter for next</p>
          </div>
          <button onClick={() => router.push("/home")} className="mt-3 w-full py-2 text-center text-[14px] font-semibold text-ink-muted lg:hidden">
            Save and finish later
          </button>
        </div>

        {/* Wide screens: context for the question being answered. */}
        <aside className="hidden xl:block">
          <div className="space-y-4">
            <Card>
              <p className="text-[13px] font-bold uppercase tracking-wider text-brand">Your progress</p>
              <p className="mt-2 text-[28px] font-extrabold leading-none text-ink">
                {done.size}
                <span className="text-[16px] font-semibold text-ink-muted"> of {questions.length}</span>
              </p>
              <div className="mt-3 h-2 rounded-full bg-surface-line">
                <div className="h-2 rounded-full bg-brand transition-[width]" style={{ width: `${(done.size / questions.length) * 100}%` }} />
              </div>
              <p className="mt-2 text-[13px] text-ink-muted">
                {areasComplete} of 12 areas complete. Saved as you go.
              </p>
            </Card>

            <Card>
              <p className="text-[13px] font-bold uppercase tracking-wider text-brand">About this area</p>
              <p className="mt-2 text-[15px] font-semibold text-ink">{area.tagline}</p>
              <p className="mt-3 text-[12px] font-bold uppercase tracking-wider text-ink-muted">Core question</p>
              <p className="mt-0.5 text-[14px] text-ink">{area.coreQuestion}</p>
            </Card>

            <Card>
              <p className="mb-2 text-[13px] font-bold uppercase tracking-wider text-brand">What the answers mean</p>
              <dl className="space-y-1">
                {SCALE.map((sc) => {
                  const on = !draft.noOccasion && draft.value === sc.value;
                  return (
                    <div key={sc.value} className={`rounded-xl px-3 py-2 ${on ? "bg-brand-soft" : ""}`}>
                      <dt className={`text-[14px] font-bold ${on ? "text-brand" : "text-ink"}`}>
                        {sc.value} · {sc.label}
                      </dt>
                      <dd className="text-[13px] text-ink-muted">{sc.meaning}</dd>
                    </div>
                  );
                })}
                <div className={`rounded-xl px-3 py-2 ${draft.noOccasion ? "bg-brand-soft" : ""}`}>
                  <dt className={`text-[14px] font-bold ${draft.noOccasion ? "text-brand" : "text-ink"}`}>No occasion yet</dt>
                  <dd className="text-[13px] text-ink-muted">There has been no opportunity. It is left out of the area score, not counted against you.</dd>
                </div>
              </dl>
            </Card>

            <Card tone="soft">
              <p className="text-[13px] font-bold uppercase tracking-wider text-brand-dark">Who sees this</p>
              <p className="mt-2 text-[14px] text-ink">
                {aboutSelf
                  ? "Only you see your answers and evidence. Your discipler sees your area scores beside theirs once you have both finished."
                  : `Only you see your answers and evidence. ${subjectFirst} sees your area scores beside theirs once you have both finished.`}
              </p>
              <p className="mt-3 text-[13px] text-ink-muted">Keys: 0 to 4 to answer, N for no occasion, Enter for next.</p>
            </Card>
          </div>
        </aside>
      </div>
    </Screen>
  );
}
