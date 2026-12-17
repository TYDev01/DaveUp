"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { MeDto } from "@daveup/shared";
import { AuthScreen, Button, Card, ErrorText, Field, H1, Loading, Screen, TopBar, inputClass } from "@/components/ui";
import { ConsoleScreen } from "@/components/ConsoleShell";
import { EmailSettings } from "@/components/EmailSettings";
import { AvatarEditor } from "@/components/AvatarEditor";
import { api, useAction } from "@/lib/api";
import { formatPhone } from "@/lib/labels";
import { nextStep, useSession } from "@/lib/session";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** Days in each month (index 1 to 12); 29 February is allowed. */
const DAYS = [31, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export default function Profile() {
  const router = useRouter();
  const { me, loading, reload } = useSession();
  const [fullName, setFullName] = useState("");
  const [preferredName, setPreferredName] = useState("");
  const [title, setTitle] = useState("");
  const [month, setMonth] = useState(0);
  const [day, setDay] = useState(0);
  const [wedding, setWedding] = useState("");
  const [showBirthday, setShowBirthday] = useState(true);
  const { busy, error, run } = useAction();

  useEffect(() => {
    if (!loading && !me) router.replace("/signin");
    if (me) {
      setFullName(me.person.fullName ?? "");
      setPreferredName(me.person.preferredName ?? "");
      setTitle(me.person.title ?? "");
      setMonth(me.person.birthday?.month ?? 0);
      setDay(me.person.birthday?.day ?? 0);
      setWedding(me.person.weddingOn ?? "");
      setShowBirthday(me.person.birthdayVisible);
    }
  }, [loading, me, router]);

  // Arriving from Celebrations ("Add your birthday"): bring the field into view.
  useEffect(() => {
    if (me && window.location.hash === "#birthday") document.getElementById("birthday")?.scrollIntoView({ block: "center" });
  }, [me]);

  if (!me) return <Loading />;
  // Onboarding uses the sign-in layout; editing later happens inside the app,
  // and administrators edit inside the Church console.
  const editing = me.membership?.status === "approved";
  const admin = editing && !!me.membership?.isAdmin;
  const back = admin ? "/admin/settings" : "/account";

  const save = () =>
    run(async () => {
      const extra = editing
        ? { preferredName: preferredName.trim() || null, title: title.trim() || null, birthday: month && day ? { month, day } : null, weddingOn: wedding || null, birthdayVisible: showBirthday }
        : {};
      const updated = await api<MeDto>("/me", { method: "PATCH", body: { fullName, ...extra } });
      await reload();
      router.replace(editing ? back : nextStep(updated));
    });

  const body = (
    <>
      <TopBar title={editing ? "Your profile" : "Create your account"} back={editing ? back : undefined} />
      <form onSubmit={(e) => (e.preventDefault(), void save())}>
        <H1 sub="This is how your organization and your discipler will know you.">{editing ? "Your profile" : "About you"}</H1>
        <AvatarEditor me={me} />
        <Field label="Full name">
          <input className={inputClass} autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} autoFocus />
        </Field>
        {editing && (
          <>
            <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3">
              <Field label="Title" hint="Optional: Pastor, Dr, Sister">
                <input className={inputClass} value={title} maxLength={30} onChange={(e) => setTitle(e.target.value)} />
              </Field>
              <Field label="Preferred name" hint="What friends call you">
                <input className={inputClass} value={preferredName} maxLength={40} placeholder={(fullName.trim().split(/\s+/)[0] ?? "")} onChange={(e) => setPreferredName(e.target.value)} />
              </Field>
            </div>
            <div id="birthday" className="scroll-mt-24">
              <Field label="Birthday" hint="Day and month only. Used for birthday greetings; we never ask for the year.">
                <div className="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-3">
                  <select aria-label="Birthday month" className={inputClass} value={month} onChange={(e) => (setMonth(Number(e.target.value)), setDay((d) => Math.min(d, DAYS[Number(e.target.value)] ?? 31)))}>
                    <option value={0}>Month</option>
                    {MONTHS.map((m, i) => (
                      <option key={m} value={i + 1}>
                        {m}
                      </option>
                    ))}
                  </select>
                  <select aria-label="Birthday day" className={inputClass} value={day} onChange={(e) => setDay(Number(e.target.value))}>
                    <option value={0}>Day</option>
                    {Array.from({ length: DAYS[month] ?? 31 }, (_, i) => (
                      <option key={i} value={i + 1}>
                        {i + 1}
                      </option>
                    ))}
                  </select>
                </div>
              </Field>
              <Field label="Wedding day" hint="Optional. For anniversary greetings; the year is only used to count how many.">
                <input type="date" className={inputClass} min="1920-01-01" max={new Date().toISOString().slice(0, 10)} value={wedding} onChange={(e) => setWedding(e.target.value)} />
              </Field>
              <label className="-mt-2 mb-5 flex cursor-pointer items-center justify-between gap-3 rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] px-4 py-3">
                <span>
                  <span className="block text-[15px] font-semibold text-ink">Show my birthday and anniversary</span>
                  <span className="block text-[13px] text-ink-muted">In Celebrations, to people in your organizations</span>
                </span>
                <input type="checkbox" className="h-5 w-5 accent-[#5B8CFF]" checked={showBirthday} onChange={(e) => setShowBirthday(e.target.checked)} />
              </label>
            </div>
          </>
        )}
        <ErrorText>{error}</ErrorText>
        <Button type="submit" disabled={busy || fullName.trim().length < 2 || (!!month !== !!day)}>
          {busy ? "Saving…" : editing ? "Save" : "Continue"}
        </Button>
      </form>

      {/* Email is changed separately: it needs a code sent to the new address. */}
      <Card className="mt-6">
        <EmailSettings me={me} />
        {me.person.phone && (
          <div className="mt-4 border-t border-surface-line pt-4">
            <p className="mb-1 text-[14px] font-semibold text-ink">Phone</p>
            <p className="text-[16px] text-ink">{formatPhone(me.person.phone)}</p>
          </div>
        )}
      </Card>
    </>
  );

  // Choose the layout without defining components during render, so inputs keep focus while typing.
  if (!editing) return <AuthScreen>{body}</AuthScreen>;
  return admin ? <ConsoleScreen narrow>{body}</ConsoleScreen> : <Screen narrow>{body}</Screen>;
}
