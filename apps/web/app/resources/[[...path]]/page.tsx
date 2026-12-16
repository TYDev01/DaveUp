"use client";
// Resources: For you, Bible, Academy and Library, with the teaching screens.
// One route picks the screen, and each new path slides in (rs.css).
import { Suspense, use } from "react";
import dynamic from "next/dynamic";
import { Loading, Screen } from "@/components/ui";
import { AcademyCertificates, CheckIn, CoursePage, Explore, LeaveCourse, LessonPage, MyAttendance, MyLearning } from "@/components/resources/Academy";
import { BibleBooks, BibleChapters, BibleHome, BibleReader } from "@/components/resources/Bible";
import { MyCertificate } from "@/components/resources/Certificate";
import { ForYou, InviteFriends, ShareVerse, VerseImages, VerseSettings } from "@/components/resources/ForYou";
import { GuidePage, Library, LibraryItem } from "@/components/resources/Library";
import { useGuard } from "@/lib/session";

const Teach = dynamic(() => import("@/components/resources/teach"), { loading: () => <Loading /> });

function pick([a, b, c, d]: string[], path: string[]) {
  switch (a) {
    case "verse": return <VerseSettings />;
    case "share": return <ShareVerse />;
    case "images": return <VerseImages />;
    case "invite": return <InviteFriends />;
    case "bible":
      if (b === "books") return <BibleBooks />;
      if (b && c) return <BibleReader slug={b} chapter={Number(c) || 1} />;
      return b ? <BibleChapters slug={b} /> : <BibleHome />;
    case "library": return b === "guide" ? <GuidePage id={c ?? ""} /> : b ? <LibraryItem id={b} /> : <Library />;
    case "certificates": return <MyCertificate code={b ?? ""} />;
    case "teach": return <Teach path={path.slice(1)} />;
    case "academy":
      if (!b) return <MyLearning />;
      if (b === "explore") return <Explore />;
      if (b === "certificates") return <AcademyCertificates />;
      if (b === "check-in") return <CheckIn sessionId={c ?? ""} />;
      if (c === "lesson") return <LessonPage courseId={b} lessonId={d ?? ""} />;
      if (c === "attendance") return <MyAttendance id={b} />;
      if (c === "leave") return <LeaveCourse id={b} />;
      return <CoursePage id={b} />;
    default: return <ForYou />;
  }
}

export default function Resources({ params }: { params: Promise<{ path?: string[] }> }) {
  const path = use(params).path ?? [];
  // The verse and the Bible need no organization; the rest says so when there is none.
  const { ready } = useGuard("person");
  if (!ready) return <Loading />;
  return (
    <Screen nav={path.length <= 1 || path[0] === "bible"}>
      <Suspense fallback={<Loading />}>
        <div key={path.join("/")}>{pick(path, path)}</div>
      </Suspense>
    </Screen>
  );
}
