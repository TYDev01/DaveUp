"use client";
// Official events, for attendees and for those who run them.
import { JournalRoute, type RoutePath } from "@/components/together/Route";
import dynamic from "next/dynamic";
import { EventCheckIn, EventCode, EventInvite, EventJoin, EventLibrary, EventMaterials, EventMyAttendance, EventNew, EventSessions, EventTeam, EventsHome, MaterialVersions, MyUploads, Publish, SessionAttendance, SessionSetup } from "@/components/together/Events";
import { Loading } from "@/components/ui";

const EventRoom = dynamic(() => import("@/components/together/EventRoom"), { ssr: false, loading: () => <Loading /> });

function pick([a, b, c, d]: string[]) {
  if (!a) return <EventsHome />;
  if (a === "new") return <EventNew />;
  if (a === "join") return <EventJoin />;
  if (a === "check-in") return <EventCheckIn sessionId={b ?? ""} />;
  switch (b) {
    case "library": return <EventLibrary id={a} />;
    case "publish": return <Publish id={a} />;
    case "material": return d === "versions" ? <MaterialVersions id={a} materialId={c ?? ""} /> : <Publish id={a} materialId={c ?? ""} />;
    case "team": return <EventTeam id={a} />;
    case "join": return <EventInvite id={a} />;
    case "uploads": return <MyUploads id={a} />;
    case "attendance": return <EventMyAttendance id={a} />;
    case "room": return <EventRoom id={a} sessionId={c ?? ""} />;
    case "sessions":
      if (!c) return <EventSessions id={a} />;
      if (c === "new") return <SessionSetup id={a} />;
      if (d === "edit") return <SessionSetup id={a} sessionId={c} />;
      return d === "code" ? <EventCode id={a} sessionId={c} /> : <SessionAttendance id={a} sessionId={c} />;
    default: return <EventMaterials id={a} />;
  }
}

export default function Page({ params }: { params: RoutePath }) {
  return <JournalRoute params={params} pick={pick} />;
}
