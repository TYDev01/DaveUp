"use client";
// The teaching screens: /resources/teach/*
import { useSearchParams } from "next/navigation";
import { Approve, Basics, CourseCertificate, CoursePrice, IntakeForm, LessonEdit, Lessons, Preview, Reorder, Review, Rules } from "./Course";
import { CloseCourse, Complete, HostCode, Instructors, Learners, ManageCourse, Register, Sessions, Submission, TeachHome } from "./Manage";
import { DesignEdit, Designs, GuideAdmin, Issued, LibraryAdmin, LibraryEdit } from "./Publish";

export default function Teach({ path }: { path: string[] }) {
  const module = useSearchParams().get("module");
  const [a, b, x, y] = path;
  if (!a) return <TeachHome />;
  if (a === "new") return <Basics id={null} />;
  if (a === "instructors") return <Instructors />;
  if (a === "library") return b ? <LibraryEdit id={b} /> : <LibraryAdmin />;
  if (a === "guides") return <GuideAdmin id={b ?? "new"} />;
  if (a === "designs") return b ? <DesignEdit id={b} /> : <Designs />;
  if (a === "issued") return <Issued id={b} />;
  switch (b) {
    case "basics": return <Basics id={a} />;
    case "lessons": return <Lessons id={a} />;
    case "lesson": return <LessonEdit id={a} lessonId={x ?? "new"} module={module} />;
    case "reorder": return <Reorder id={a} />;
    case "intake": return <IntakeForm id={a} />;
    case "rules": return <Rules id={a} />;
    case "price": return <CoursePrice id={a} />;
    case "certificate": return <CourseCertificate id={a} />;
    case "review": return <Review id={a} />;
    case "preview": return <Preview id={a} />;
    case "approve": return <Approve id={a} />;
    case "learners": return <Learners id={a} />;
    case "submissions": return <Submission id={a} lessonId={x ?? ""} personId={y ?? ""} />;
    case "sessions": return <Sessions id={a} />;
    case "session": return <Register id={a} sessionId={x ?? ""} />;
    case "code": return <HostCode id={a} sessionId={x ?? ""} />;
    case "complete": return <Complete id={a} />;
    case "close": return <CloseCourse id={a} />;
    default: return <ManageCourse id={a} />;
  }
}
