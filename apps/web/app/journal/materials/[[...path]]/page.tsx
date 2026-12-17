"use client";
// Adding a material to an entry, and reading one with my notes.
import { JournalRoute, type RoutePath } from "@/components/together/Route";
import { AddMaterial, Reader, Storage } from "@/components/together/Materials";

function pick([a, b]: string[]) {
  if (a === "add" && b) return <AddMaterial entryId={b} />;
  if ((a === "entry" || a === "event") && b) return <Reader from={a} id={b} />;
  return <Storage />;
}

export default function Page({ params }: { params: RoutePath }) {
  return <JournalRoute params={params} pick={pick} />;
}
