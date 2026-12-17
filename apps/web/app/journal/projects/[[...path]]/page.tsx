"use client";
// Projects: new, overview, task board, adding and editing.
import { JournalRoute, type RoutePath } from "@/components/together/Route";
import { Project, ProjectAdd, ProjectEdit, ProjectNew, ProjectsList, TaskBoard } from "@/components/together/Projects";
import { Page as Frame } from "@/components/together/kit";

function pick([a, b]: string[]) {
  if (!a) return <Frame back="/journal?tab=plans" title="Projects" big><ProjectsList /></Frame>;
  if (a === "new") return <ProjectNew />;
  if (b === "tasks") return <TaskBoard id={a} />;
  if (b === "add") return <ProjectAdd id={a} />;
  if (b === "edit") return <ProjectEdit id={a} />;
  return <Project id={a} />;
}

export default function Page({ params }: { params: RoutePath }) {
  return <JournalRoute params={params} pick={pick} />;
}
