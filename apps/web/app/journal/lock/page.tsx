"use client";
// Journal lock settings (V3 "App lock"): a PIN on this device, and how long
// the journal stays open when you leave it.
import { useEffect, useState } from "react";
import { Button, ErrorText, Loading, Screen } from "@/components/ui";
import { IconButton, Svg, paths } from "@/components/glass";
import { LOCK_AFTER, checkPin, readLock, setAfter, setPin, turnOff, type LockSettings } from "@/lib/journalLock";
import { useGuard } from "@/lib/session";

const pinOk = (p: string) => /^\d{4,6}$/.test(p);

export default function LockSettingsPage() {
  const { ready } = useGuard("person");
  const [s, setS] = useState<LockSettings | null | undefined>(undefined);
  const [mode, setMode] = useState<null | "set" | "change" | "off">(null);
  const [after, setAfterState] = useState(1);
  const [current, setCurrent] = useState("");
  const [pin, setPinText] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => {
    const l = readLock();
    setS(l);
    if (l) setAfterState(l.after);
  }, []);
  if (!ready || s === undefined) return <Loading />;

  const reset = () => (setMode(null), setCurrent(""), setPinText(""), setAgain(""), setError(null));
  const save = async () => {
    setError(null);
    if (mode === "change" || mode === "off") {
      if (!(await checkPin(current))) return setError("Your current PIN did not match.");
      if (mode === "off") {
        turnOff();
        setS(null);
        setDone("Journal lock is off.");
        return reset();
      }
    }
    if (!pinOk(pin)) return setError("Use 4 to 6 digits.");
    if (pin !== again) return setError("The two PINs are not the same.");
    await setPin(pin, after);
    setS(readLock());
    setDone(mode === "change" ? "PIN changed." : "Journal lock is on.");
    reset();
  };
  const digits = "w-full rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] px-4 py-3 text-center text-[22px] tracking-[0.5em] text-ink placeholder:tracking-normal placeholder:text-[15px]";
  const field = (id: string, label: string, v: string, set: (x: string) => void, auto = false) => (
    <div className="mb-4">
      <label htmlFor={id} className="mb-1.5 block text-[14px] font-semibold text-ink">
        {label}
      </label>
      <input id={id} type="password" inputMode="numeric" autoComplete="off" maxLength={6} className={digits} value={v} onChange={(e) => set(e.target.value.replace(/\D/g, ""))} autoFocus={auto} placeholder="4 to 6 digits" />
    </div>
  );

  return (
    <Screen narrow>
      <div className="mb-5 flex items-center gap-3">
        <IconButton label="Back" href="/journal">
          <Svg size={16} stroke={2.2}>
            {paths.back}
          </Svg>
        </IconButton>
        <div>
          <p className="text-[13px] text-ink-muted">This device</p>
          <h1 className="font-display text-[28px] font-bold leading-tight text-ink">Journal lock</h1>
        </div>
      </div>
      {done && (
        <p role="status" className="mb-4 rounded-2xl border border-ok/30 bg-ok/10 px-4 py-3 text-[14px] font-semibold text-ink">
          {done}
        </p>
      )}

      <div className="glass-card rounded-card p-4">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-[16px] font-semibold text-ink">Lock Journal</p>
            <p className="text-[13.5px] text-ink-muted">Ask for a PIN before showing your journal on this device</p>
          </div>
          <span className={`shrink-0 rounded-full px-3 py-1 text-[13px] font-bold ${s ? "bg-[#5B8CFF]/15 text-[#8FB0FF]" : "bg-ink/[0.08] text-ink-muted"}`}>{s ? "On" : "Off"}</span>
        </div>
        {s && (
          <div className="mt-4">
            <label htmlFor="lock-after" className="mb-1.5 block text-[14px] font-semibold text-ink">
              Lock after
            </label>
            <select id="lock-after" className="glass-pill min-h-[48px] w-full rounded-2xl bg-transparent px-4 text-[15px] text-ink" value={after} onChange={(e) => (setAfterState(Number(e.target.value)), setAfter(Number(e.target.value)), setDone("Saved."))}>
              {LOCK_AFTER.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {mode ? (
        <div className="glass-card mt-4 rounded-card p-4">
          {(mode === "change" || mode === "off") && field("pin-cur", "Current PIN", current, setCurrent, true)}
          {mode !== "off" && (
            <>
              {field("pin-new", mode === "change" ? "New PIN" : "Choose a PIN", pin, setPinText, mode === "set")}
              {field("pin-again", "Enter it again", again, setAgain)}
              {mode === "set" && (
                <div className="mb-4">
                  <label htmlFor="lock-after-new" className="mb-1.5 block text-[14px] font-semibold text-ink">
                    Lock after
                  </label>
                  <select id="lock-after-new" className="glass-pill min-h-[48px] w-full rounded-2xl bg-transparent px-4 text-[15px] text-ink" value={after} onChange={(e) => setAfterState(Number(e.target.value))}>
                    {LOCK_AFTER.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </>
          )}
          <ErrorText>{error}</ErrorText>
          <div className="flex gap-2">
            <Button variant={mode === "off" ? "danger" : "primary"} onClick={() => void save()}>
              {mode === "off" ? "Turn off" : mode === "change" ? "Change PIN" : "Turn on"}
            </Button>
            <Button variant="ghost" onClick={reset}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-4 flex flex-col gap-2">
          {s ? (
            <>
              <Button variant="secondary" full onClick={() => (setDone(null), setMode("change"))}>
                Change PIN
              </Button>
              <Button variant="ghost" full className="!text-danger" onClick={() => (setDone(null), setMode("off"))}>
                Turn off Journal lock
              </Button>
            </>
          ) : (
            <Button full onClick={() => (setDone(null), setMode("set"))}>
              Turn on
            </Button>
          )}
        </div>
      )}

      <div className="glass-card mt-6 rounded-card p-4">
        <p className="text-[15px] font-semibold text-ink">Good to know</p>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-[14px] text-ink-muted">
          <li>The lock covers your journal and year wrap-up on this device only. Set it on each device you use.</li>
          <li>Your PIN never leaves this device.</li>
          <li>Forgot it? Sign out and sign in again: that removes the lock on this device.</li>
          <li>Journal lock is not end-to-end encryption.</li>
        </ul>
      </div>
    </Screen>
  );
}
