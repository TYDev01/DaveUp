"use client";
// New journal entry (V3): with no type chosen, the Create grid; sermon notes
// get their own form; every other type uses the general editor.
import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import type { JournalListDto } from "@daveup/shared";
import { Loading, Screen } from "@/components/ui";
import { CreatePage } from "@/components/journal/CreateSheet";
import { EntryForm } from "@/components/journal/EntryForm";
import { SermonForm } from "@/components/journal/SermonForm";
import { isKind } from "@/components/journal/format";
import { useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

/** useSearchParams needs a Suspense boundary (Next 15). */
export default function NewEntryPage() {
  return (
    <Suspense fallback={<Loading />}>
      <NewEntry />
    </Suspense>
  );
}

function NewEntry() {
  const { ready } = useGuard("person");
  const params = useSearchParams();
  const k = params.get("kind");
  const kind = isKind(k) ? k : null;
  // Adding a task or goal from inside a goal or project.
  const parent = params.get("parent");
  // The disciplers this person could share with.
  const list = useApi<JournalListDto>(ready && kind ? "/journal" : null);
  if (!ready || (kind && list.loading)) return <Loading />;
  const targets = list.data?.shareTargets ?? [];

  return (
    <Screen narrow>
      {!kind ? <CreatePage /> : kind === "sermon" ? <SermonForm targets={targets} /> : <EntryForm key={kind} kind={kind} targets={targets} parentId={parent} />}
    </Screen>
  );
}
