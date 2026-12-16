"use client";
// Report something, or block someone.
import { JournalRoute, type RoutePath } from "@/components/together/Route";
import { ReportBlock } from "@/components/together/Share";

function pick() {
  return <ReportBlock />;
}

export default function Page({ params }: { params: RoutePath }) {
  return <JournalRoute params={params} pick={pick} />;
}
