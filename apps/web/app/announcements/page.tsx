"use client";
// Announcements from DaveUp meant for you: live ones, newest first. The Home
// card opens this page; closing a card there leaves it here until it expires.
import Link from "next/link";
import type { AnnouncementsDto } from "@daveup/shared";
import { UpdateCard } from "@/components/announcements/UpdateCard";
import { Card, ErrorText, H1, Loading, Screen, TopBar } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

const ago = (iso: string) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (m < 60) return "Just now";
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  const d = Math.round(m / 1440);
  return d === 1 ? "Yesterday" : `${d} days ago`;
};

export default function Announcements() {
  const { ready } = useGuard("person");
  const news = useApi<AnnouncementsDto>(ready ? "/announcements" : null);
  if (!ready || news.loading) return <Loading />;
  const list = news.data?.list ?? [];
  return (
    <Screen nav>
      <TopBar back title="Announcements" />
      <H1 sub={<>Updates from the DaveUp team. Ideas, help and chat are in the <Link href="/community" className="font-semibold text-brand">DaveUp Community</Link>.</>}>Announcements</H1>
      <ErrorText>{news.error?.message}</ErrorText>
      {list.length === 0 ? (
        <Card tone="soft">
          <p className="text-[15px] text-ink">Nothing new right now. Updates from DaveUp appear here.</p>
        </Card>
      ) : (
        <ul className="space-y-3">
          {list.map((a) => (
            <li key={a.id}>
              <UpdateCard a={a} showLevel meta={`DaveUp team · ${ago(a.startsAt)}`} />
            </li>
          ))}
        </ul>
      )}
    </Screen>
  );
}
