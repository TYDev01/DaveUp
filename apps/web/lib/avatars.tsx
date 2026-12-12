"use client";
// Profile pictures. One small list from the API says who in your organization
// has a picture (and its version), so faces can show photos without asking
// the server for each one; everyone else keeps their initials.
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { AvatarDirectoryDto } from "@daveup/shared";
import { useApi } from "./api";
import { useSession } from "./session";

interface AvatarValue {
  /** The picture's address, or null to show initials. */
  urlFor: (personId: string | null | undefined) => string | null;
  /** Ask again who has a picture (after you change yours). */
  refresh: () => Promise<void>;
}

const AvatarContext = createContext<AvatarValue>({ urlFor: () => null, refresh: async () => {} });

export const avatarUrl = (personId: string, version: string) => `/api/people/${personId}/avatar?v=${version}`;

export function AvatarProvider({ children }: { children: ReactNode }) {
  const { me } = useSession();
  const member = me?.membership?.status === "approved";
  // Keyed by organization, so switching organization loads its people.
  const dir = useApi<AvatarDirectoryDto>(member ? `/people/avatars?org=${me!.membership!.churchId}` : null);
  const mine = me?.person.avatarVersion ?? null;
  const myId = me?.person.id ?? null;

  const urlFor = useCallback(
    (personId: string | null | undefined) => {
      if (!personId) return null;
      // Your own picture comes from your session, so a change shows at once.
      const v = personId === myId ? mine : dir.data?.[personId];
      return v ? avatarUrl(personId, v) : null;
    },
    [dir.data, mine, myId],
  );
  const value = useMemo(() => ({ urlFor, refresh: dir.reload }), [urlFor, dir.reload]);
  return <AvatarContext.Provider value={value}>{children}</AvatarContext.Provider>;
}

export function useAvatars() {
  return useContext(AvatarContext);
}

/**
 * A person's photo laid over whatever is underneath (their initials), filling
 * a round parent that is `relative overflow-hidden`. If the picture cannot
 * load, the initials stay.
 */
export function AvatarPhoto({ personId }: { personId: string | null | undefined }) {
  const url = useAvatars().urlFor(personId);
  const [failed, setFailed] = useState<string | null>(null);
  if (!url || failed === url) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a small private image behind the session cookie
    <img src={url} alt="" draggable={false} onError={() => setFailed(url)} className="absolute inset-0 h-full w-full rounded-full object-cover" />
  );
}
