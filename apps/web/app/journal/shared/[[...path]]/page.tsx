"use client";
// What others shared with me.
import { JournalRoute, type RoutePath } from "@/components/together/Route";
import { SharedEntry, SharedWithMe } from "@/components/together/Share";

function pick([a]: string[]) {
  return a ? <SharedEntry id={a} /> : <SharedWithMe />;
}

export default function Page({ params }: { params: RoutePath }) {
  return <JournalRoute params={params} pick={pick} />;
}
