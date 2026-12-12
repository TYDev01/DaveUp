"use client";
// Edit one journal entry. Every save keeps what it said before as a version.
import { use } from "react";
import type { JournalEntryDetailDto, JournalListDto } from "@daveup/shared";
import { Loading, Screen } from "@/components/ui";
import { EntryForm } from "@/components/journal/EntryForm";
import { useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

export default function EditEntryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { ready } = useGuard("person");
  const detail = useApi<JournalEntryDetailDto>(ready ? `/journal/${id}` : null);
  const list = useApi<JournalListDto>(ready ? "/journal" : null);
  if (!ready || detail.loading || list.loading) return <Loading />;
  if (!detail.data || detail.data.entry.deletedAt)
    return (
      <Screen narrow>
        <p className="py-16 text-center text-[15px] text-ink-muted">This entry cannot be edited. Restore it from Recently deleted first.</p>
      </Screen>
    );
  const e = detail.data.entry;
  return (
    <Screen narrow>
      <EntryForm key={e.id} kind={e.kind} entry={e} targets={list.data?.shareTargets ?? []} />
    </Screen>
  );
}
