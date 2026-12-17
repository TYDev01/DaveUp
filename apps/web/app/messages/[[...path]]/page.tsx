"use client";
import { useSearchParams } from "next/navigation";
import { Suspense, use } from "react";
import { Chat, Thread } from "@/components/spaces/Chat";
import { Empty, Skel } from "@/components/spaces/kit";
import { ArchivedView, BrowseView, DraftsView, FilesView, SavedView, SearchView } from "@/components/spaces/Lists";
import { MeetingsView } from "@/components/spaces/Meetings";
import { CheckInsView } from "@/components/spaces/Questions";
import { SpaceHome, TopicsView } from "@/components/spaces/Space";

const Choose = () => (
  <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
    <Empty n="thread" title="Choose a conversation">
      Message anyone in your organization, or a space you are in. Share files and start calls from any conversation.
    </Empty>
  </div>
);

function Pick({ path: [a, b, c] }: { path: string[] }) {
  const params = useSearchParams();
  switch (a) {
    case undefined: return <Choose />;
    case "search": return <SearchView />;
    case "files": return <FilesView />;
    case "archived": return <ArchivedView />;
    case "saved": return <SavedView />;
    case "drafts": return <DraftsView first={params.get("tab") === "scheduled" ? "scheduled" : "drafts"} />;
    case "browse": return <BrowseView />;
    case "check-ins": return <CheckInsView />;
    case "meetings": return <MeetingsView openId={b} />;
    case "spaces": return b ? <SpaceHome id={b} requests={c === "requests"} /> : <BrowseView />;
    case "channels": return b ? <TopicsView id={b} /> : <Choose />;
    default: return b === "thread" && c ? <Thread id={a} mid={c} /> : <Chat id={a} />;
  }
}

export default function Spaces({ params }: { params: Promise<{ path?: string[] }> }) {
  const path = use(params).path ?? [];
  return (
    <Suspense fallback={<Skel />}>
      <Pick path={path} />
    </Suspense>
  );
}
