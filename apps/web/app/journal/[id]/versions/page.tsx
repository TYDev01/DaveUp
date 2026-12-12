"use client";
// Version history (V3): what an entry said before each edit. Restoring makes a
// new version, so nothing is overwritten. Automatic versions are kept 30 days;
// named ones while the entry exists.
import { use, useState } from "react";
import { useRouter } from "next/navigation";
import { JOURNAL_KIND_LABEL, type JournalEntryDetailDto, type JournalEntryDto, type JournalVersionDto } from "@daveup/shared";
import { Button, ErrorText, Loading, Screen, Sheet, inputClass } from "@/components/ui";
import { IconButton, Svg, paths } from "@/components/glass";
import { RichText } from "@/components/journal/formParts";
import { api, useAction, useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

const at = (iso: string) => {
  const d = new Date(iso);
  const day = d.toDateString() === new Date().toDateString() ? "Today" : d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  return `${day}, ${d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`;
};

export default function VersionsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { ready } = useGuard("person");
  const detail = useApi<JournalEntryDetailDto>(ready ? `/journal/${id}` : null);
  const versions = useApi<JournalVersionDto[]>(ready ? `/journal/${id}/versions` : null);
  const [open, setOpen] = useState<JournalVersionDto | null>(null);
  const [naming, setNaming] = useState<JournalVersionDto | null>(null);
  if (!ready || detail.loading || versions.loading) return <Loading />;
  const e = detail.data?.entry;
  if (!e) return <Loading />;
  const list = versions.data ?? [];

  return (
    <Screen narrow>
      <div className="mb-4 flex items-center gap-3">
        <IconButton label="Back" href={`/journal/${id}`}>
          <Svg size={16} stroke={2.2}>
            {paths.back}
          </Svg>
        </IconButton>
        <div className="min-w-0">
          <p className="truncate text-[13px] text-ink-muted">{e.title || JOURNAL_KIND_LABEL[e.kind]}</p>
          <h1 className="font-display text-[26px] font-bold leading-tight text-ink">Version history</h1>
        </div>
      </div>
      <div className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
        <div className="p-4">
          <p className="text-[15px] font-semibold text-ink">Current version</p>
          <p className="text-[13px] text-ink-muted">{at(e.updatedAt)} · You</p>
        </div>
        {list.map((v) => (
          <div key={v.id} className="p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[15px] font-semibold text-ink">{v.name ?? at(v.createdAt)}</p>
                <p className="text-[13px] text-ink-muted">{v.name ? `${at(v.createdAt)} · Named version` : "Automatic version"}</p>
                <p className="mt-1 line-clamp-2 text-[13.5px] text-ink/80">{v.title ? `${v.title}: ` : ""}{v.body}</p>
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              <Button variant="ghost" className="!min-h-[38px] !w-auto !px-3 text-[14px]" onClick={() => setOpen(v)}>
                Preview
              </Button>
              <Button variant="ghost" className="!min-h-[38px] !w-auto !px-3 text-[14px]" onClick={() => setNaming(v)}>
                {v.name ? "Rename" : "Name version"}
              </Button>
            </div>
          </div>
        ))}
        {!list.length && <p className="p-4 text-[14px] text-ink-muted">No earlier versions. Each time you edit the words, the version before is kept here.</p>}
      </div>
      <p className="mt-4 text-[13px] leading-relaxed text-ink-muted">Restoring creates a new version. Nothing is overwritten. Automatic versions are kept for 30 days; named versions stay while the entry exists.</p>

      {open && <Preview v={open} entryId={id} onRestored={(x) => router.replace(`/journal/${x.id}`)} onClose={() => setOpen(null)} />}
      {naming && (
        <NameSheet
          v={naming}
          entryId={id}
          onSaved={(nv) => versions.setData(list.map((x) => (x.id === nv.id ? nv : x)))}
          onClose={() => setNaming(null)}
        />
      )}
    </Screen>
  );
}

function Preview({ v, entryId, onRestored, onClose }: { v: JournalVersionDto; entryId: string; onRestored: (e: JournalEntryDto) => void; onClose: () => void }) {
  const { busy, error, run } = useAction();
  return (
    <Sheet title={v.name ?? at(v.createdAt)} onClose={onClose}>
      <p className="mb-1 text-[12.5px] font-semibold text-ink-muted">{JOURNAL_KIND_LABEL[v.kind]}</p>
      {v.title && <p className="font-display text-[18px] font-bold text-ink">{v.title}</p>}
      <div className="mt-2 max-h-[40vh] overflow-y-auto whitespace-pre-wrap text-[15px] leading-relaxed text-ink/90">
        <RichText text={v.body} />
      </div>
      <ErrorText>{error}</ErrorText>
      <Button full className="mt-5" disabled={busy} onClick={() => void run(async () => onRestored(await api<JournalEntryDto>(`/journal/${entryId}/versions/${v.id}/restore`, { method: "POST" })))}>
        {busy ? "Restoring…" : "Restore as new"}
      </Button>
    </Sheet>
  );
}

function NameSheet({ v, entryId, onSaved, onClose }: { v: JournalVersionDto; entryId: string; onSaved: (v: JournalVersionDto) => void; onClose: () => void }) {
  const [name, setName] = useState(v.name ?? "");
  const { busy, error, run } = useAction();
  const save = (value: string | null) => run(async () => (onSaved(await api<JournalVersionDto>(`/journal/${entryId}/versions/${v.id}`, { method: "PUT", body: { name: value } })), onClose()));
  return (
    <Sheet title="Name version" onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), void save(name.trim()))}>
        <input aria-label="Version name" className={inputClass} placeholder="Before the big edit" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        <p className="mt-2 text-[13px] text-ink-muted">Named versions stay while the entry exists.</p>
        <ErrorText>{error}</ErrorText>
        <Button type="submit" full className="mt-4" disabled={busy || !name.trim()}>
          Save name
        </Button>
        {v.name && (
          <Button type="button" variant="ghost" full className="mt-2" disabled={busy} onClick={() => void save(null)}>
            Remove name
          </Button>
        )}
      </form>
    </Sheet>
  );
}
