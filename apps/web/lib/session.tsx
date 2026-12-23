"use client";
import { createContext, useContext, useEffect, useMemo, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { staffCan, type MeDto, type StaffPermission } from "@daveup/shared";
import { useApi } from "./api";
import { draftsBelongTo } from "./drafts";

interface SessionValue {
  me: MeDto | null;
  loading: boolean;
  reload: () => Promise<void>;
}

const SessionContext = createContext<SessionValue>({ me: null, loading: true, reload: async () => {} });

export function SessionProvider({ children }: { children: ReactNode }) {
  const { data, loading, reload, error } = useApi<MeDto>("/me");
  const me = error?.status === 401 ? null : data;
  // Before anything below reads a draft.
  useMemo(() => me && typeof window !== "undefined" && draftsBelongTo(me.person.id), [me?.person.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return <SessionContext.Provider value={{ me, loading, reload }}>{children}</SessionContext.Provider>;
}

export function useSession() {
  return useContext(SessionContext);
}

// ---- "Just me" (V3 onboarding): a personal journal with no organization. ----
// Kept on this device. The journal belongs to the person, so it works without
// an organization; joining or setting one up later keeps every entry.
const SOLO_KEY = "daveup.solo";

/** True when this person chose "Just me" on this device. */
export function isSolo(): boolean {
  try {
    return typeof window !== "undefined" && localStorage.getItem(SOLO_KEY) === "1";
  } catch {
    return false;
  }
}

export function setSolo(on: boolean) {
  try {
    if (on) localStorage.setItem(SOLO_KEY, "1");
    else localStorage.removeItem(SOLO_KEY);
  } catch {}
}

const TWO_FACTOR = "/account/two-factor";
/** DaveUp staff who must turn on two-factor sign-in first: the API gives them no permissions until then. */
const staffLocked = (me: MeDto) => !!me.twoFactorNeeded && !!me.person.staff && me.person.staff.permissions.length === 0;

/** Where a person belongs, given how far through onboarding they are. Admins land in the Church console. */
export function nextStep(me: MeDto | null): string {
  if (!me) return "/signin";
  if (!me.person.fullName) return "/profile";
  // DaveUp staff who do not belong to a church go straight to the staff console.
  // "Personal use": the journal, with the organization sheet a tap away.
  if (!me.membership) return me.personal ? "/journal" : me.person.staff && !staffLocked(me) ? "/staff" : "/start";
  if (me.membership.status === "pending" || me.membership.churchStatus === "suspended") return "/pending";
  return me.membership.isAdmin ? "/admin" : "/home";
}

/**
 * Where to go right after signing in. DaveUp staff open the staff console, even
 * when they also belong to an organization ("Back to my organization" is there).
 */
export function afterSignIn(me: MeDto | null): string {
  // Their administrator or staff tools are waiting for two-factor sign-in.
  if (me?.twoFactorNeeded && me.person.fullName) return TWO_FACTOR;
  if (me?.person.staff && me.person.fullName) return "/staff";
  return nextStep(me);
}

function isApprovedMember(me: MeDto | null): boolean {
  return !!me?.person.fullName && me.membership?.status === "approved" && me.membership.churchStatus !== "suspended";
}

/**
 * Guard for the DaveUp staff console: any staff role, and any of `need` when
 * given. Staff whose role does not include a page go to the overview.
 */
export function useStaffGuard(...need: StaffPermission[]) {
  const { me, loading } = useSession();
  const router = useRouter();
  const staff = me?.person.staff ?? null;
  const locked = !!me && staffLocked(me);
  const ok = staffCan(staff, ...need) && !locked;
  useEffect(() => {
    if (!loading && !ok) router.replace(locked ? TWO_FACTOR : staff ? "/staff" : nextStep(me));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, ok, me, router]);
  return { me: ok ? me! : null, ready: !loading && ok };
}

/**
 * Guard for app screens. `need`:
 *  - "member": signed in and an approved church member (default). Admins may
 *    open the member app too, from the console.
 *  - "admin": approved member who is a church administrator
 *  - "library": an approved member, or DaveUp staff (Training and Resources)
 *  - "person": anyone signed in with a name (the journal, which needs no organization)
 */
export function useGuard(need: "member" | "admin" | "library" | "person" = "member") {
  const { me, loading } = useSession();
  const router = useRouter();
  const path = usePathname();
  const ok =
    need === "person"
      ? !!me?.person.fullName
      : need === "library"
        ? isApprovedMember(me) || staffCan(me?.person.staff, "learn")
        : isApprovedMember(me) && (need === "member" || !!me!.membership!.isAdmin);
  useEffect(() => {
    if (loading) return;
    if (!ok) router.replace(need === "admin" && me?.twoFactorNeeded ? TWO_FACTOR : isApprovedMember(me) ? "/home" : nextStep(me));
  }, [loading, ok, me, router, path]);
  return { me: ok ? me! : null, ready: !loading && ok };
}
