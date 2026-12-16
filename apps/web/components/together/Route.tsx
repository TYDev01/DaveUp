"use client";
// The frame of every shared Journal screen: signed in, with the app's
// navigation, and each new path sliding in (rs.css).
import { Suspense, use, type ReactNode } from "react";
import { Loading, Screen } from "@/components/ui";
import { useGuard } from "@/lib/session";

export type RoutePath = Promise<{ path?: string[] }>;
export function JournalRoute({ params, pick }: { params: RoutePath; pick: (path: string[]) => ReactNode }) {
  const path = use(params).path ?? [];
  const { ready } = useGuard("person");
  if (!ready) return <Loading />;
  return (
    <Screen nav={!path.length}>
      <Suspense fallback={<Loading />}>
        <div key={path.join("/")}>{pick(path)}</div>
      </Suspense>
    </Screen>
  );
}
