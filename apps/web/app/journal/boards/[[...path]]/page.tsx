"use client";
// Vision boards, mine and shared.
import { JournalRoute, type RoutePath } from "@/components/together/Route";
import { Achieved, Areas, Board, BoardExport, BoardSettings, BoardStart, Boards, CardEdit, CardPage, SharedNew } from "@/components/together/Boards";

function pick([a, b, c, d]: string[]) {
  if (!a) return <Boards />;
  if (a === "new") return <BoardStart />;
  if (a === "shared") return <SharedNew />;
  if (b === "areas") return <Areas id={a} />;
  if (b === "settings") return <BoardSettings id={a} />;
  if (b === "export") return <BoardExport id={a} />;
  if (b === "card" && c) return c === "new" ? <CardEdit id={a} /> : d === "edit" ? <CardEdit id={a} cardId={c} /> : d === "achieved" ? <Achieved id={a} cardId={c} /> : <CardPage id={a} cardId={c} />;
  return <Board id={a} />;
}

export default function Page({ params }: { params: RoutePath }) {
  return <JournalRoute params={params} pick={pick} />;
}
