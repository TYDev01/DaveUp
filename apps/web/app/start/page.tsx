"use client";
// Onboarding, step 1 of 2 (V3): "How will you use DaveUp?" Just me (a personal
// journal, no organization needed), join an organization, or set one up.
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loading } from "@/components/ui";
import { Constellation, IconButton, PrimaryCta, StepIndicator, Svg, paths } from "@/components/glass";
import { ModeCard, modeIcons } from "@/components/onboarding/ModeCard";
import { ModePreview, type Mode } from "@/components/onboarding/ModePreview";
import { afterSignIn, isSolo, nextStep, setSolo, useSession } from "@/lib/session";
import { takeJoinRedirect } from "@/components/OrgSwitcher";

const NEXT: Record<Mode, string> = { me: "/journal", join: "/join", setup: "/register-church" };

export default function StartPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Start />
    </Suspense>
  );
}

function Start() {
  const { me, loading } = useSession();
  const router = useRouter();
  // Google sign-in comes back here with ?signedin=1: staff go to the staff console.
  // ?choose=1 opens this screen on purpose (from "Organization" in the bar), even after "Just me".
  // Read from the router, not window.location: on an in-app link the address is not updated yet.
  const params = useSearchParams();
  const step = params.has("signedin") ? afterSignIn(me) : nextStep(me);
  // "Replay onboarding" (organization sheet): show this screen to anyone, and change nothing.
  const replay = params.has("replay") && !!me;
  const [mode, setMode] = useState<Mode>("me");

  useEffect(() => {
    if (loading || replay) return;
    // Signed in from an invite link: carry on to that organization.
    const invited = takeJoinRedirect(me);
    if (invited) router.replace(invited);
    else if (step !== "/start") router.replace(step);
    else if (isSolo() && !params.has("choose")) router.replace("/journal");
  }, [loading, step, router, me, params, replay]);

  if (loading || (step !== "/start" && !replay)) return <Loading />;

  const go = () => {
    if (replay) return router.replace(step === "/start" ? "/journal" : step);
    setSolo(mode === "me");
    router.push(NEXT[mode]);
  };

  return (
    <div className="app-ambient relative min-h-dvh overflow-hidden">
      <Constellation />
      {/* A soft light behind the preview on wide screens. */}
      <div aria-hidden className="pointer-events-none absolute right-[-10%] top-1/2 hidden h-[640px] w-[640px] -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgb(18_53_133/0.35)_0%,transparent_65%)] lg:block" />
      <main className="relative mx-auto flex min-h-dvh w-full max-w-md flex-col px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-6 md:justify-center md:py-12 lg:grid lg:max-w-6xl lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)] lg:items-center lg:gap-16 lg:px-10 xl:gap-24">
        <div className="flex flex-1 flex-col justify-between md:flex-none">
          <div>
            <div className="mb-6 flex items-center justify-between">
              <IconButton label="Back" onClick={() => router.back()}>
                <Svg size={16} stroke={2.2}>
                  {paths.back}
                </Svg>
              </IconButton>
              {replay ? <span className="rounded-full border border-[var(--glass-line)] px-3 py-1 text-[12px] font-semibold text-ink-muted">Replay · nothing changes</span> : <StepIndicator step={1} of={2} />}
            </div>
  
            <div className="mb-7">
              <p className="mb-2 text-[12px] font-semibold uppercase tracking-[0.12em] text-accent">Choose where to start</p>
              <h1 className="font-display text-[28px] font-bold leading-[1.18] tracking-[-0.025em] text-ink">How will you use DaveUp?</h1>
            </div>
  
            <div role="radiogroup" aria-label="How will you use DaveUp?" className="space-y-3.5">
              <ModeCard icon={modeIcons.me} title="Just me" sub="A personal journal. No organization needed." selected={mode === "me"} onSelect={() => setMode("me")} />
              <ModeCard icon={modeIcons.join} title="Join an organization" sub="I have an invitation link or code." selected={mode === "join"} onSelect={() => setMode("join")} />
              <ModeCard icon={modeIcons.setup} title="Set up an organization" sub="I want to invite and lead others." selected={mode === "setup"} onSelect={() => setMode("setup")} />
            </div>
  
            <div className="mt-5 flex items-start gap-3 px-1">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center text-glow" aria-hidden>
                <Svg size={20}>{paths.shield}</Svg>
              </span>
              <p className="text-[13px] leading-relaxed text-ink-muted">
                You can join or set up an organization later. <span className="font-medium text-ink">Your journal stays yours.</span>
              </p>
            </div>
          </div>
  
          <div className="pt-6 md:pt-8">
            <PrimaryCta onClick={go}>
              <span>{replay ? "Done" : "Continue"}</span>
              <Svg size={16} stroke={2.4}>
                {paths.arrow}
              </Svg>
            </PrimaryCta>
          </div>
        </div>

        <aside className="hidden lg:block" aria-live="polite">
          <ModePreview mode={mode} />
        </aside>
      </main>
    </div>
  );
}
