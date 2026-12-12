"use client";
// Shared pieces of "Your Line" on Home: who sits on the rings, favourites
// (kept on the membership, so they follow the person across devices) and the
// initials avatar.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import { AvatarPhoto } from "@/lib/avatars";
import { LINE_MAX_FAVORITES, type LineFavoritesInput, type LinePersonDto, type RelationshipStatus } from "@daveup/shared";

/** Someone on the orbit. `role` says how they relate to the person at the centre. */
export interface OrbitPerson {
  personId: string;
  name: string;
  disciples: number;
  relationshipId: string | null;
  status: RelationshipStatus | null;
  role: "discipler" | "line" | "branch";
}

export const fromLine = (p: LinePersonDto, role: OrbitPerson["role"]): OrbitPerson => ({
  personId: p.personId,
  name: p.fullName,
  disciples: p.disciples,
  relationshipId: p.relationshipId,
  status: p.status,
  role,
});

export const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

const PALETTE = ["#123585", "#1F5FA8", "#3B2F8F", "#0E6B6B", "#7A3B5E", "#8A5A12", "#2F6B4F", "#5B3FA0"];

/** A steady colour per person, so the same face keeps its colour everywhere. */
export function colourFor(key: string): string {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length]!;
}

/** A face: the person's photo when they have one (`seed` is their person id), otherwise initials on their colour. */
export function Avatar({ name, seed, size, className = "" }: { name: string; seed?: string; size: number; className?: string }) {
  return (
    <span
      aria-hidden
      style={{ width: size, height: size, background: `linear-gradient(145deg, ${colourFor(seed ?? name)}, rgb(7 9 15 / 0.85) 140%)`, fontSize: Math.round(size * 0.34) }}
      className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-full font-display font-bold tracking-tight text-white ${className}`}
    >
      {initialsOf(name)}
      <AvatarPhoto personId={seed} />
    </span>
  );
}

/**
 * Favourites sit on the inner ring. They are kept on the person's membership,
 * so every device shows the same ring; `server` is the list that came with
 * GET /line. Changes show at once and are saved in the background. Until
 * someone chooses, the first people in their line are shown there, so a small
 * line is not all on the outer ring.
 */
export function useFavorites(churchId: string | null | undefined, line: LinePersonDto[], server: string[] | null) {
  /** The latest local change, shown until the server copy catches up. */
  const [local, setLocal] = useState<string[] | null>(null);
  const pending = useRef(0);

  // A fresh server copy (after a save, or when the tab comes back into view
  // with a change from another device) replaces the local one.
  useEffect(() => {
    if (pending.current === 0) setLocal(null);
  }, [server]);

  const ids = useMemo(() => {
    const inLine = new Set(line.map((p) => p.personId));
    return (local ?? server ?? line.map((p) => p.personId)).filter((id) => inLine.has(id)).slice(0, LINE_MAX_FAVORITES);
  }, [local, server, line]);

  const save = useCallback((next: string[]) => {
    setLocal(next);
    pending.current++;
    api("/line/favorites", { method: "PUT", body: { personIds: next } satisfies LineFavoritesInput })
      .catch(() => setLocal(null)) // not saved: show what the server has
      .finally(() => pending.current--);
  }, []);

  // Favourites used to be kept only on the device. Bring an old choice across
  // once, if nothing has been chosen on the server yet, then forget it.
  useEffect(() => {
    if (!churchId) return;
    const key = `daveup.line.fav.${churchId}`;
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return;
      localStorage.removeItem(key);
      if (server !== null || line.length === 0) return;
      const v = JSON.parse(raw) as unknown;
      const inLine = new Set(line.map((p) => p.personId));
      const old = Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && inLine.has(x)).slice(0, LINE_MAX_FAVORITES) : [];
      if (old.length > 0) save(old);
    } catch {}
  }, [churchId, server, line, save]);

  /** Returns false when the inner ring is full. */
  const toggle = useCallback(
    (personId: string): boolean => {
      const on = ids.includes(personId);
      if (!on && ids.length >= LINE_MAX_FAVORITES) return false;
      save(on ? ids.filter((id) => id !== personId) : [...ids, personId]);
      return true;
    },
    [ids, save],
  );

  /** Put someone on the inner ring (in place of `swapWith` when it is full) or take them off. */
  const place = useCallback(
    (personId: string, inner: boolean, swapWith: string | null = null): boolean => {
      if (!inner) save(ids.filter((id) => id !== personId));
      else if (ids.includes(personId)) return true;
      else if (ids.length < LINE_MAX_FAVORITES) save([...ids, personId]);
      else if (swapWith && ids.includes(swapWith)) save(ids.map((id) => (id === swapWith ? personId : id)));
      else return false;
      return true;
    },
    [ids, save],
  );

  return { ids, toggle, place };
}
