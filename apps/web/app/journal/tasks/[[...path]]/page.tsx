"use client";
// One shared task, or a new one.
import { JournalRoute, type RoutePath } from "@/components/together/Route";
import { TaskNew, TaskPage } from "@/components/together/Projects";

function pick([a]: string[]) {
  return !a || a === "new" ? <TaskNew /> : <TaskPage id={a} />;
}

export default function Page({ params }: { params: RoutePath }) {
  return <JournalRoute params={params} pick={pick} />;
}
