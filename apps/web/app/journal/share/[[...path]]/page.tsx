"use client";
// Who can open something of mine, and adding people.
import { JournalRoute, type RoutePath } from "@/components/together/Route";
import { ShareAccess, ShareAdd, SharedWithMe } from "@/components/together/Share";

function pick([a, b, c]: string[]) {
  const target = a === "entries" || a === "items" ? a : null;
  if (!target || !b) return <SharedWithMe />;
  return c === "add" ? <ShareAdd target={target} id={b} /> : <ShareAccess target={target} id={b} />;
}

export default function Page({ params }: { params: RoutePath }) {
  return <JournalRoute params={params} pick={pick} />;
}
