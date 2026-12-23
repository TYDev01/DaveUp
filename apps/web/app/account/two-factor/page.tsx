"use client";
// Two-factor sign-in: turn it on with an authenticator app, recovery codes, turn it off.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { RECOVERY_CODES, type RecoveryCodesDto, type TwoFactorDto, type TwoFactorSetupDto } from "@daveup/shared";
import { fmtDate } from "@/components/console/billing";
import { QrCode } from "@/components/console/InviteCard";
import { Button, Card, ErrorText, Field, H1, Loading, Pill, Screen, TopBar, inputClass } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { afterSignIn, useSession } from "@/lib/session";

type Stage = "view" | "scan" | "codes" | "new-codes" | "off";

export default function TwoFactor() {
  const { me, loading, reload } = useSession();
  const router = useRouter();
  const state = useApi<TwoFactorDto>(me ? "/me/two-factor" : null);
  const [stage, setStage] = useState<Stage>("view");
  const [setup, setSetup] = useState<TwoFactorSetupDto | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [code, setCode] = useState("");
  /** They came because it is required: afterwards, on to what was waiting. */
  const [wanted, setWanted] = useState(false);
  const { busy, error, setError, run } = useAction();
  useEffect(() => {
    if (!loading && !me) router.replace("/signin");
  }, [loading, me, router]);
  if (!me || (state.loading && !state.data)) return <Loading />;
  const s = state.data;

  const show = (next: Stage) => {
    setCode("");
    setError(null);
    setStage(next);
  };
  const start = () =>
    run(async () => {
      setSetup(await api<TwoFactorSetupDto>("/me/two-factor/setup", { method: "POST" }));
      setWanted(!!me.twoFactorNeeded);
      show("scan");
    });
  const confirm = (path: "enable" | "recovery-codes") =>
    run(async () => {
      const r = await api<RecoveryCodesDto>(`/me/two-factor/${path}`, { method: "POST", body: { code } });
      setCodes(r.codes);
      show("codes");
      await Promise.all([state.reload(), reload()]);
    });
  const turnOff = () =>
    run(async () => {
      state.setData(await api<TwoFactorDto>("/me/two-factor/disable", { method: "POST", body: { code } }));
      show("view");
      await reload();
    });
  const done = () => {
    setCodes([]);
    show("view");
    if (wanted) router.replace(afterSignIn(me));
  };

  const field = (label: string, hint: string, recovery: boolean) => (
    <Field label={label} hint={hint}>
      <input
        className={`${inputClass} text-center text-[22px] tracking-[0.2em]`}
        inputMode={recovery ? "text" : "numeric"}
        autoComplete="one-time-code"
        autoCapitalize="characters"
        maxLength={recovery ? 14 : 7}
        value={code}
        onChange={(e) => setCode(e.target.value)}
        autoFocus
      />
    </Field>
  );
  const buttons = (label: string, danger = false) => (
    <div className="flex flex-col gap-2 md:flex-row md:gap-3">
      <Button type="submit" variant={danger ? "danger" : "primary"} disabled={busy || code.replace(/\W/g, "").length < 6}>
        {busy ? "Checking…" : label}
      </Button>
      <Button type="button" variant="ghost" disabled={busy} onClick={() => show("view")}>
        Cancel
      </Button>
    </div>
  );

  return (
    <Screen narrow>
      <TopBar back={true} title="Two-factor sign-in" />
      <H1 sub="After you sign in, DaveUp also asks for a code from an app on your phone. Someone who gets into your email still can't get into your account.">Two-factor sign-in</H1>
      <ErrorText>{state.error?.message}</ErrorText>

      {s && stage === "view" && (
        <Card>
          <div className="mb-2 flex items-center gap-3">
            <h2 className="text-[18px] font-bold text-ink">Authenticator app</h2>
            {s.enabledAt ? <Pill tone="green">On</Pill> : <Pill>Off</Pill>}
          </div>
          {s.requiredBy.length > 0 && <p className="mb-3 text-[15px] font-semibold text-ink">Required by {s.requiredBy.join(", ")}.</p>}
          {s.enabledAt ? (
            <>
              <p className="text-[15px] text-ink-muted">On since {fmtDate(s.enabledAt)}.</p>
              <p className={`mb-4 mt-1 text-[15px] ${s.recoveryLeft <= 3 ? "font-semibold text-danger" : "text-ink-muted"}`}>
                {s.recoveryLeft} of {RECOVERY_CODES} recovery codes left.
              </p>
              <div className="flex flex-col gap-2 md:flex-row md:gap-3">
                <Button variant="secondary" onClick={() => show("new-codes")}>
                  Get new recovery codes
                </Button>
                {s.requiredBy.length === 0 && (
                  <Button variant="ghost" onClick={() => show("off")}>
                    Turn off
                  </Button>
                )}
              </div>
            </>
          ) : (
            <>
              <p className="mb-4 text-[15px] text-ink-muted">You need an authenticator app, such as Google Authenticator, Microsoft Authenticator or 2FAS. Your other devices will be signed out.</p>
              <ErrorText>{error}</ErrorText>
              <Button disabled={busy} onClick={start}>
                {busy ? "Please wait…" : "Turn on"}
              </Button>
            </>
          )}
        </Card>
      )}

      {stage === "scan" && setup && (
        <Card>
          <form onSubmit={(e) => (e.preventDefault(), void confirm("enable"))}>
            <h2 className="mb-3 text-[18px] font-bold text-ink">1. Add DaveUp to your app</h2>
            <p className="mb-3 text-[15px] text-ink-muted">In the app, add an account and scan this code.</p>
            <div className="mb-3 inline-block overflow-hidden rounded-2xl">
              <QrCode text={setup.uri} size={200} label="QR code for your authenticator app" />
            </div>
            <p className="text-[15px] text-ink-muted">
              On this phone?{" "}
              <a href={setup.uri} className="font-semibold text-brand hover:underline">
                Open your app
              </a>
              , or type this key into it:
            </p>
            <p className="mb-6 mt-1 select-all font-mono text-[15px] font-bold text-ink">{setup.secret.match(/.{1,4}/g)!.join(" ")}</p>
            <h2 className="mb-3 text-[18px] font-bold text-ink">2. Enter the code it shows</h2>
            {field("6-digit code", "It changes every 30 seconds.", false)}
            <ErrorText>{error}</ErrorText>
            {buttons("Turn on")}
          </form>
        </Card>
      )}

      {stage === "codes" && <RecoveryCodes codes={codes} onDone={done} />}

      {stage === "new-codes" && (
        <Card>
          <form onSubmit={(e) => (e.preventDefault(), void confirm("recovery-codes"))}>
            <h2 className="mb-1 text-[18px] font-bold text-ink">New recovery codes</h2>
            <p className="mb-4 text-[15px] text-ink-muted">Your old codes stop working.</p>
            {field("Code", "From your app, or a recovery code.", true)}
            <ErrorText>{error}</ErrorText>
            {buttons("Get new codes")}
          </form>
        </Card>
      )}

      {stage === "off" && (
        <Card>
          <form onSubmit={(e) => (e.preventDefault(), void turnOff())}>
            <h2 className="mb-1 text-[18px] font-bold text-ink">Turn off two-factor sign-in</h2>
            <p className="mb-4 text-[15px] text-ink-muted">Your account will be easier to break into.</p>
            {field("Code", "From your app, or a recovery code.", true)}
            <ErrorText>{error}</ErrorText>
            {buttons("Turn off", true)}
          </form>
        </Card>
      )}
    </Screen>
  );
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const text = `DaveUp recovery codes\nEach code works once, when you do not have your authenticator app.\n\n${codes.join("\n")}\n`;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      // Clipboard blocked: the codes are on screen to copy by hand.
    }
  };
  return (
    <Card>
      <h2 className="mb-1 text-[18px] font-bold text-ink">Save your recovery codes</h2>
      <p className="mb-4 text-[15px] text-ink-muted">If you lose your phone, a recovery code gets you in. Each works once. Keep them somewhere safe that is not your phone: they are not shown again.</p>
      <ul className="mb-4 grid grid-cols-2 gap-2 rounded-2xl bg-[var(--glass-fill)] p-4 text-center font-mono text-[15px] font-bold text-ink">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <div className="mb-4 flex flex-wrap gap-4">
        <button type="button" onClick={() => void copy()} className="text-[15px] font-semibold text-brand hover:underline">
          {copied ? "Copied" : "Copy"}
        </button>
        <a href={`data:text/plain;charset=utf-8,${encodeURIComponent(text)}`} download="DaveUp recovery codes.txt" className="text-[15px] font-semibold text-brand hover:underline">
          Download
        </a>
      </div>
      <label className="mb-4 flex cursor-pointer items-center gap-3 text-[15px] text-ink">
        <input type="checkbox" className="h-5 w-5 accent-[#5B8CFF]" checked={saved} onChange={(e) => setSaved(e.target.checked)} />I have saved my recovery codes
      </label>
      <Button disabled={!saved} onClick={onDone}>
        Done
      </Button>
    </Card>
  );
}
