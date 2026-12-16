"use client";
// The monthly look-back.
import { JournalRoute, type RoutePath } from "@/components/together/Route";
import { Highlights, Lookback, LookbackSaved, PastLookbacks, Reflect } from "@/components/together/Lookback";

function pick([a, b, c, d]: string[]) {
  if (a === "past") return <PastLookbacks />;
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(a ?? "") ? a! : undefined;
  if (!month) return <Lookback />;
  if (b === "highlights") return <Highlights month={month} />;
  if (b === "reflect") return <Reflect month={month} />;
  if (b === "saved") return <LookbackSaved month={month} />;
  return <Lookback month={month} />;
}

export default function Page({ params }: { params: RoutePath }) {
  return <JournalRoute params={params} pick={pick} />;
}
