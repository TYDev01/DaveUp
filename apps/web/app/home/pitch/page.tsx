"use client";
// Home, Pitch view (V3): your line on a floodlit pitch, and the "Return the
// pass" game. The bottom bar steps aside while a game is on.
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { LineDto } from "@daveup/shared";
import { ErrorText, Loading, Screen } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";
import { useFavorites } from "@/components/home/line/model";
import { PitchGame } from "@/components/pitch/PitchGame";

export default function PitchPage() {
  const { me, ready } = useGuard();
  const router = useRouter();
  const line = useApi<LineDto>(ready ? "/line" : null);
  const fav = useFavorites(me?.membership?.churchId, line.data?.line ?? [], line.data?.favorites ?? null);
  const [phase, setPhase] = useState<"idle" | "play" | "over">("idle");

  if (!ready || !me || line.loading) return <Loading />;
  if (!line.data)
    return (
      <Screen nav>
        <ErrorText>{line.error?.message ?? "Could not load your line."}</ErrorText>
      </Screen>
    );

  return (
    <Screen nav={phase !== "play"} fill>
      <PitchGame me={me} line={line.data} favorites={fav.ids} onTeam={() => router.push("/home")} onPhase={setPhase} />
    </Screen>
  );
}
