"use client";
// Team notes: written together, live.
import { JournalRoute, type RoutePath } from "@/components/together/Route";
import { Compare, LiveNote, NoteNew, NoteTalk, SectionPage, TeamNotes, Versions } from "@/components/together/Notes";

function pick([a, b, c]: string[]) {
  if (!a) return <TeamNotes />;
  if (a === "new") return <NoteNew />;
  if (b === "comments") return <NoteTalk id={a} />;
  if (b === "section" && c) return <SectionPage id={a} sectionId={c} />;
  if (b === "versions") return c ? <Compare id={a} versionId={c} /> : <Versions id={a} />;
  return <LiveNote id={a} />;
}

export default function Page({ params }: { params: RoutePath }) {
  return <JournalRoute params={params} pick={pick} />;
}
