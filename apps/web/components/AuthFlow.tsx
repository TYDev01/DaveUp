"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { AuthMethodsDto, MeDto, SignedInDto } from "@daveup/shared";
import { AuthScreen, Button, ErrorText, Field, H1, LinkButton, Loading, TopBar, inputClass } from "@/components/ui";
import { api, ApiError, useAction, useApi } from "@/lib/api";
import { afterSignIn, useSession } from "@/lib/session";
import { takeJoinRedirect } from "./OrgSwitcher";
import { TermsCheckbox } from "./TermsCheckbox";

type Mode = "signin" | "signup";
type Stage = "enter" | "code" | "second";

const MUST_AGREE = "Tick the box to agree to the Terms and Conditions and Privacy Policy";

/** Why a Google sign-in came back to this page (the API adds ?google=...). */
const GOOGLE_PROBLEM: Record<string, string> = {
  cancelled: "Google sign-in was cancelled. You can try again, or use your email instead.",
  expired: "That Google sign-in took too long or was opened in another browser. Please try again.",
  unverified: "Google has not confirmed that email address. Use another Google account, or sign in with your email.",
  failed: "We could not finish signing you in with Google. Please try again in a moment.",
  off: "Google sign-in is not available right now. Use your email instead.",
};

/** Google's "G" mark, unaltered, as Google's branding guidelines require. */
function GoogleMark() {
  return (
    <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

/**
 * "Sign in with Google": the G at the left, in DaveUp's card colours (white
 * text in dark mode, dark text in light mode), shaped like DaveUp's own buttons. After a tap it
 * shows that Google is opening, since leaving the page can take a moment.
 */
function GoogleButton({ label, href, blocked }: { label: string; href: string; blocked?: () => void }) {
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    // Coming back with the browser's Back button restores this page as it was; reset it.
    const reset = (e: PageTransitionEvent) => e.persisted && setLeaving(false);
    window.addEventListener("pageshow", reset);
    return () => window.removeEventListener("pageshow", reset);
  }, []);
  return (
    <a
      href={href}
      onClick={(e) => {
        if (blocked) {
          e.preventDefault();
          blocked();
        } else if (leaving) e.preventDefault();
        else setLeaving(true);
      }}
      aria-busy={leaving}
      className={`group relative flex min-h-[52px] w-full items-center justify-center rounded-2xl glass-card px-14 text-[16px] font-semibold text-ink shadow-[0_1px_2px_rgba(15,31,77,0.06)] transition-all duration-150 hover:border-ink-faint hover:bg-surface hover:shadow-[0_2px_8px_rgba(15,31,77,0.10)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 active:scale-[0.99] active:shadow-none md:min-h-[48px] ${leaving ? "pointer-events-none opacity-80" : ""}`}
    >
      <span className="absolute left-4 flex h-8 w-8 items-center justify-center md:left-5">
        {leaving ? <span className="h-5 w-5 animate-spin rounded-full border-2 border-surface-line border-t-[#4285F4]" aria-hidden="true" /> : <GoogleMark />}
      </span>
      {leaving ? "Opening Google…" : label}
    </a>
  );
}

/** The second step: a code from the authenticator app, or a recovery code. */
function SecondStep({ onDone, onStartOver }: { onDone: (r: SignedInDto) => Promise<void>; onStartOver: (why?: string) => void }) {
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState(false);
  const { busy, error, setError, run } = useAction();
  const send = () =>
    run(async () => {
      try {
        await onDone(await api<SignedInDto>("/auth/two-factor", { method: "POST", body: { code } }));
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return onStartOver(e.message);
        throw e;
      }
    });
  const enough = code.replace(/[^a-z0-9]/gi, "").length >= (recovery ? 10 : 6);
  return (
    <AuthScreen>
      <form onSubmit={(e) => (e.preventDefault(), void send())}>
        <H1 sub={recovery ? "Enter one of the recovery codes you saved. Each works once." : "Open your authenticator app and enter the code it shows for DaveUp."}>{recovery ? "Use a recovery code" : "One more step"}</H1>
        <Field label={recovery ? "Recovery code" : "6-digit code"}>
          <input
            key={String(recovery)}
            className={`${inputClass} text-center text-[24px] ${recovery ? "tracking-[0.1em]" : "tracking-[0.5em]"}`}
            inputMode={recovery ? "text" : "numeric"}
            autoComplete="one-time-code"
            autoCapitalize="characters"
            maxLength={recovery ? 14 : 6}
            value={code}
            onChange={(e) => setCode(recovery ? e.target.value : e.target.value.replace(/\D/g, ""))}
            autoFocus
          />
        </Field>
        <ErrorText>{error}</ErrorText>
        <Button type="submit" disabled={busy || !enough}>
          {busy ? "Checking…" : "Sign in"}
        </Button>
        <Button type="button" variant="ghost" className="mt-2" disabled={busy} onClick={() => (setCode(""), setError(null), setRecovery(!recovery))}>
          {recovery ? "Use my authenticator app" : "I don't have my phone"}
        </Button>
        <Button type="button" variant="ghost" className="mt-1" disabled={busy} onClick={() => onStartOver()}>
          Start again
        </Button>
        {recovery && <p className="mt-4 text-center text-[14px] text-ink-muted">Lost your recovery codes too? Write to support@daveup.app.</p>}
      </form>
    </AuthScreen>
  );
}

/**
 * Sign in and sign up. Both use a 6-digit code sent by email (no password),
 * or Google when it is set up. Sign-up also asks for your name, so the next
 * step is finding your organization.
 */
export function AuthFlow({ mode }: { mode: Mode }) {
  const router = useRouter();
  const { reload } = useSession();
  const methods = useApi<AuthMethodsDto>("/auth/methods");
  const [stage, setStage] = useState<Stage>("enter");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [agreed, setAgreed] = useState(false);
  const { busy, error, setError, run } = useAction();

  const [googleProblem, setGoogleProblem] = useState<string | null>(null);
  useEffect(() => {
    const why = new URLSearchParams(window.location.search).get("google");
    // Google signed them in, and a second code is needed.
    if (new URLSearchParams(window.location.search).get("step") === "2") setStage("second");
    if (why) setGoogleProblem(GOOGLE_PROBLEM[why] ?? GOOGLE_PROBLEM.failed!);
  }, []);

  if (methods.loading) return <Loading />;
  const signup = mode === "signup";

  const goOn = async (r: SignedInDto) => {
    if (r.twoFactor) {
      setCode("");
      return setStage("second");
    }
    // Save the name given on the sign-up form (an existing account keeps its name).
    // and record that the Terms and Privacy Policy were agreed to.
    if (signup) {
      const named = r.needsProfile && fullName.trim().length >= 2;
      await api("/me", { method: "PATCH", body: { ...(named ? { fullName: fullName.trim() } : {}), acceptTerms: true } });
    }
    await reload();
    const me = await api<MeDto>("/me");
    router.replace(takeJoinRedirect(me) ?? afterSignIn(me));
  };

  const startOver = () => {
    setStage("enter");
    setCode("");
    setError(null);
  };

  const sendCode = () =>
    run(async () => {
      if (signup && fullName.trim().length < 2) throw new Error("Enter your full name");
      if (signup && !agreed) throw new Error(MUST_AGREE);
      if (!/^\S+@\S+\.\S+$/.test(email.trim())) throw new Error("Enter your email address, for example ada@example.com");
      await api("/auth/email/request", { method: "POST", body: { email } });
      setStage("code");
      setCode("");
    });

  const verify = () =>
    run(async () => {
      await goOn(await api<SignedInDto>("/auth/email/verify", { method: "POST", body: { email, code } }));
    });

  if (stage === "second")
    return (
      <SecondStep
        onDone={goOn}
        onStartOver={(why) => {
          startOver();
          if (why) setError(why);
        }}
      />
    );

  if (stage === "code") {
    const where = email.trim().toLowerCase();
    return (
      <AuthScreen>
        <TopBar back={true} />
        <form onSubmit={(e) => (e.preventDefault(), void verify())}>
          <H1 sub={`We sent a 6-digit code to ${where}. It expires in 10 minutes. Check your spam folder if you cannot see it.`}>
            Enter your code
          </H1>
          <Field label="6-digit code">
            <input
              className={`${inputClass} text-center text-[24px] tracking-[0.5em]`}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              autoFocus
            />
          </Field>
          <ErrorText>{error}</ErrorText>
          <Button type="submit" disabled={busy || code.length !== 6}>
            {busy ? "Checking…" : signup ? "Create account" : "Sign in"}
          </Button>
          <Button type="button" variant="ghost" className="mt-2" disabled={busy} onClick={() => (setError(null), void sendCode())}>
            Send a new code
          </Button>
          <Button type="button" variant="ghost" className="mt-1" disabled={busy} onClick={startOver}>
            Use a different email
          </Button>
        </form>
      </AuthScreen>
    );
  }

  const valid = email.trim().length >= 5 && (!signup || (fullName.trim().length >= 2 && agreed));

  return (
    <AuthScreen>
      <TopBar back="/" />
      <form onSubmit={(e) => (e.preventDefault(), void sendCode())}>
        <H1
          sub={signup ? "Join your organization on DaveUp. We will email you a 6-digit code to confirm it is you." : "Enter your email and we will send you a 6-digit code."}
        >
          {signup ? "Create your account" : "Sign in"}
        </H1>
        {methods.data?.google && (
          <>
            <GoogleButton
              label={signup ? "Sign up with Google" : "Sign in with Google"}
              href={signup ? "/api/auth/google/start?terms=1" : "/api/auth/google/start"}
              blocked={signup && !agreed ? () => setError(MUST_AGREE) : undefined}
            />
            <div className="my-6 flex items-center gap-3 text-[13px] font-semibold text-ink-faint" aria-hidden="true">
              <span className="h-px flex-1 bg-surface-line" />
              or use your email
              <span className="h-px flex-1 bg-surface-line" />
            </div>
          </>
        )}
        {signup && (
          <Field label="Full name">
            <input className={inputClass} autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} autoFocus />
          </Field>
        )}
        <Field label="Email address">
          <input
            className={inputClass}
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoFocus={!signup}
          />
        </Field>
        {signup && <TermsCheckbox checked={agreed} onChange={(v) => (setAgreed(v), v && error === MUST_AGREE && setError(null))} />}
        <ErrorText>{error ?? googleProblem ?? methods.error?.message}</ErrorText>
        <Button type="submit" disabled={busy || !valid}>
          {busy ? "Sending…" : "Send code"}
        </Button>
      </form>
      {!signup && (
      <p className="mt-4 text-center text-[13px] text-ink-muted">
        By continuing you agree to the{" "}
        <Link href="/terms" className="font-semibold text-brand hover:underline">
          Terms
        </Link>{" "}
        and{" "}
        <Link href="/privacy" className="font-semibold text-brand hover:underline">
          Privacy Policy
        </Link>
        .
      </p>
      )}

      <div className="mt-6 border-t border-surface-line pt-6 text-center">
        {signup ? (
          <p className="text-[15px] text-ink-muted">
            Already have an account?{" "}
            <Link href="/signin" className="font-semibold text-brand hover:underline">
              Sign in
            </Link>
          </p>
        ) : (
          <>
            <p className="mb-3 text-[15px] text-ink-muted">New to DaveUp?</p>
            <LinkButton href="/signup" variant="secondary">
              Create an account
            </LinkButton>
          </>
        )}
      </div>
    </AuthScreen>
  );
}
