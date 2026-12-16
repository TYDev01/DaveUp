"use client";
// Organising the journal (V3): folders (one level of subfolders), moving an
// entry, tags, and the compact entry card that opens an entry's own page.
import Link from "next/link";
import { useState, type KeyboardEvent } from "react";
import {
  JOURNAL_FOLDER_COLOURS,
  JOURNAL_KIND_LABEL,
  JOURNAL_TAGS_MAX,
  JOURNAL_TAG_MAX,
  type JournalEntryDto,
  type JournalFolderColour,
  type JournalFolderDto,
  type JournalFoldersDto,
} from "@daveup/shared";
import { Button, ErrorText, Sheet, inputClass } from "@/components/ui";
import { Badge, Svg, kindTone, paths } from "@/components/glass";
import { api, useAction, useApi } from "@/lib/api";
import { aboutLabel, dueLabel, when } from "./format";

export const FOLDER_COLOUR: Record<JournalFolderColour, string> = { amber: "#F5B544", violet: "#A78BFA", pink: "#F472B6", cyan: "#22D3EE" };
const COLOUR_LABEL: Record<JournalFolderColour, string> = { amber: "Amber", violet: "Violet", pink: "Pink", cyan: "Cyan" };

export const useJournalFolders = (enabled = true) => useApi<JournalFoldersDto>(enabled ? "/journal/folders" : null);

/** "Work / Launch". */
export function folderPath(folders: JournalFolderDto[], id: string | null | undefined): string {
  if (!id) return "Unfiled";
  const f = folders.find((x) => x.id === id);
  if (!f) return "Unfiled";
  const parent = f.parentId ? folders.find((x) => x.id === f.parentId) : null;
  return parent ? `${parent.name} / ${f.name}` : f.name;
}

/** Folders in display order: each top-level folder followed by its subfolders. */
export function orderedFolders(folders: JournalFolderDto[]): (JournalFolderDto & { depth: 0 | 1 })[] {
  const top = folders.filter((f) => !f.parentId).sort((a, b) => a.name.localeCompare(b.name));
  return top.flatMap((t) => [
    { ...t, depth: 0 as const },
    ...folders
      .filter((f) => f.parentId === t.id)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((f) => ({ ...f, depth: 1 as const })),
  ]);
}

export function FolderDot({ colour, size = 10 }: { colour: JournalFolderColour | null; size?: number }) {
  return <span aria-hidden className="inline-block shrink-0 rounded-full" style={{ width: size, height: size, background: colour ? FOLDER_COLOUR[colour] : "var(--glass-line)" }} />;
}

/** New folder, or rename / move / recolour one. */
export function FolderSheet({
  folders,
  editing,
  parentId: initialParent = null,
  onDone,
  onClose,
}: {
  folders: JournalFolderDto[];
  editing?: JournalFolderDto;
  parentId?: string | null;
  onDone: (all: JournalFoldersDto, createdName?: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(editing?.name ?? "");
  const [parentId, setParentId] = useState<string | null>(editing ? editing.parentId : initialParent);
  const [colour, setColour] = useState<JournalFolderColour | null>(editing?.colour ?? null);
  const { busy, error, run } = useAction();
  const hasKids = !!editing && folders.some((f) => f.parentId === editing.id);
  // Only top-level folders can hold subfolders, and not the one being edited.
  const parents = folders.filter((f) => !f.parentId && f.id !== editing?.id);
  const save = () =>
    run(async () => {
      const body = { name: name.trim(), parentId, colour };
      const all = editing
        ? await api<JournalFoldersDto>(`/journal/folders/${editing.id}`, { method: "PATCH", body })
        : await api<JournalFoldersDto>("/journal/folders", { method: "POST", body });
      onDone(all, editing ? undefined : body.name);
      onClose();
    });
  return (
    <Sheet title={editing ? "Edit folder" : "New folder"} onClose={onClose}>
      <form onSubmit={(e) => (e.preventDefault(), void save())}>
        <label htmlFor="folder-name" className="mb-1.5 block text-[14px] font-semibold text-ink">
          Folder name
        </label>
        <input id="folder-name" className={`${inputClass} mb-5`} placeholder="Add a name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        <label htmlFor="folder-parent" className="mb-1.5 block text-[14px] font-semibold text-ink">
          Inside
        </label>
        <select id="folder-parent" className={`${inputClass} mb-1.5`} value={parentId ?? ""} disabled={hasKids} onChange={(e) => setParentId(e.target.value || null)}>
          <option value="">No parent folder</option>
          {parents.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
        <p className="mb-5 text-[12.5px] text-ink-muted">{hasKids ? "This folder has subfolders, so it stays at the top." : "One level of subfolders."}</p>
        <fieldset className="mb-5">
          <legend className="mb-2 text-[14px] font-semibold text-ink">Colour</legend>
          <div className="flex flex-wrap gap-2">
            {[null, ...JOURNAL_FOLDER_COLOURS].map((c) => (
              <button
                key={c ?? "none"}
                type="button"
                aria-pressed={colour === c}
                onClick={() => setColour(c)}
                className={`flex min-h-[40px] items-center gap-2 rounded-full px-3.5 text-[14px] font-semibold ${colour === c ? "bg-ink text-surface" : "glass-pill text-ink-muted"}`}
              >
                <FolderDot colour={c} />
                {c ? COLOUR_LABEL[c] : "None"}
              </button>
            ))}
          </div>
        </fieldset>
        <p className="mb-4 text-[13px] text-ink-muted">Folders do not control sharing.</p>
        <ErrorText>{error}</ErrorText>
        <Button type="submit" full disabled={busy || !name.trim()}>
          {busy ? "Saving…" : editing ? "Save folder" : "Create folder"}
        </Button>
      </form>
    </Sheet>
  );
}

/** Move one entry to a folder. Never changes who can see it. */
export function MoveSheet({ entry, onMoved, onClose }: { entry: JournalEntryDto; onMoved: (e: JournalEntryDto) => void; onClose: () => void }) {
  const folders = useJournalFolders();
  const [choice, setChoice] = useState<string | null>(entry.folderId);
  const [creating, setCreating] = useState(false);
  const { busy, error, run } = useAction();
  const move = () => run(async () => (onMoved(await api<JournalEntryDto>(`/journal/${entry.id}`, { method: "PATCH", body: { folderId: choice } })), onClose()));
  const all = folders.data?.folders ?? [];
  const opt = (id: string | null, label: string, depth = 0, colour: JournalFolderColour | null = null) => (
    <button
      key={id ?? "unfiled"}
      type="button"
      role="radio"
      aria-checked={choice === id}
      onClick={() => setChoice(id)}
      className={`flex min-h-[52px] w-full items-center gap-3 px-4 text-left hover:bg-[var(--glass-fill-hover)] ${depth ? "pl-10" : ""}`}
    >
      <FolderDot colour={colour} />
      <span className="flex-1 text-[15px] font-semibold text-ink">{label}</span>
      <span className={`flex h-5 w-5 items-center justify-center rounded-full border-2 ${choice === id ? "border-[#5B8CFF] bg-[#5B8CFF]" : "border-ink-faint"}`}>{choice === id && <span className="h-2 w-2 rounded-full bg-white" />}</span>
    </button>
  );
  if (creating)
    return (
      <FolderSheet
        folders={all}
        onDone={(f, name) => {
          folders.setData(f);
          const made = f.folders.find((x) => x.name === name && !all.some((o) => o.id === x.id));
          if (made) setChoice(made.id);
        }}
        onClose={() => setCreating(false)}
      />
    );
  return (
    <Sheet title="Move to folder" onClose={onClose}>
      <p className="-mt-3 mb-4 truncate text-[14px] text-ink-muted">{entry.title || entry.body.split("\n")[0]}</p>
      <div role="radiogroup" aria-label="Folder" className="glass-card divide-y divide-[var(--glass-line)] overflow-hidden rounded-card">
        {opt(null, "Unfiled")}
        {orderedFolders(all).map((f) => opt(f.id, f.name, f.depth, f.colour))}
        <button type="button" onClick={() => setCreating(true)} className="flex min-h-[52px] w-full items-center gap-3 px-4 text-left text-[15px] font-semibold text-[#8FB0FF] hover:bg-[var(--glass-fill-hover)]">
          <Svg size={16}>{paths.plus}</Svg> New folder
        </button>
      </div>
      <p className="mt-3 text-[13px] text-ink-muted">Moving an entry never changes who can see it.</p>
      <ErrorText>{error}</ErrorText>
      <Button full className="mt-4" disabled={busy || choice === entry.folderId} onClick={() => void move()}>
        {busy ? "Moving…" : "Move"}
      </Button>
    </Sheet>
  );
}

/** Tags as chips, typed and added with Enter or a comma. */
export function TagEditor({ tags, onChange, suggestions = [] }: { tags: string[]; onChange: (t: string[]) => void; suggestions?: string[] }) {
  const [text, setText] = useState("");
  const add = (raw: string) => {
    const t = raw.replace(/^#+/, "").trim().slice(0, JOURNAL_TAG_MAX);
    if (!t || tags.length >= JOURNAL_TAGS_MAX || tags.some((x) => x.toLowerCase() === t.toLowerCase())) return setText("");
    onChange([...tags, t]);
    setText("");
  };
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      add(text);
    } else if (e.key === "Backspace" && !text && tags.length) onChange(tags.slice(0, -1));
  };
  const offered = suggestions.filter((s) => !tags.some((t) => t.toLowerCase() === s.toLowerCase()) && (!text || s.toLowerCase().startsWith(text.toLowerCase()))).slice(0, 6);
  return (
    <div>
      <div className="flex flex-wrap items-center gap-1.5 rounded-2xl border border-[var(--glass-line)] bg-[var(--glass-fill)] p-2">
        {tags.map((t) => (
          <span key={t} className="flex items-center gap-1 rounded-full bg-ink/[0.08] py-1 pl-3 pr-1 text-[13px] font-semibold text-ink">
            #{t}
            <button type="button" aria-label={`Remove tag ${t}`} onClick={() => onChange(tags.filter((x) => x !== t))} className="flex h-6 w-6 items-center justify-center rounded-full text-ink-muted hover:bg-ink/10 hover:text-ink">
              <Svg size={12} stroke={2.4}>
                {paths.close}
              </Svg>
            </button>
          </span>
        ))}
        {tags.length < JOURNAL_TAGS_MAX && (
          <input
            aria-label="Add a tag"
            className="min-h-[32px] min-w-[120px] flex-1 bg-transparent px-2 text-[14px] text-ink placeholder:text-ink-faint focus:outline-none"
            placeholder={tags.length ? "Add another" : "+ Tag"}
            value={text}
            maxLength={JOURNAL_TAG_MAX}
            onChange={(e) => (e.target.value.endsWith(",") ? add(e.target.value.slice(0, -1)) : setText(e.target.value))}
            onKeyDown={onKey}
            onBlur={() => text && add(text)}
          />
        )}
      </div>
      {offered.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {offered.map((s) => (
            <button key={s} type="button" onClick={() => add(s)} className="rounded-full border border-[var(--glass-line)] px-2.5 py-1 text-[12.5px] font-semibold text-ink-muted hover:text-ink">
              #{s}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Who can see it, in a few words. */
export function accessLabel(e: JournalEntryDto): string {
  const first = e.sharedWith?.disciplerName.split(" ")[0];
  if (!first) return e.others ? `Shared with ${e.others}` : "Only me";
  return `Shared with ${first}${e.others ? ` + ${e.others}` : ""}`;
}

/** An entry as a card that opens its page (Today's Recent, the Timeline). */
export function EntryLinkCard({ e, folders }: { e: JournalEntryDto; folders?: JournalFolderDto[] }) {
  const tone = kindTone(e.kind);
  const first = e.body.trim() === (e.title ?? "").trim() ? null : e.body;
  const meta = [aboutLabel(e), folders && e.folderId ? folderPath(folders, e.folderId) : null, accessLabel(e)].filter(Boolean).join(" · ");
  return (
    <Link href={`/journal/${e.id}`} className="glass-card glass-hover block rounded-card p-4">
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="flex items-center gap-2">
          <Badge tone={tone === "glow" ? "glow" : tone === "accent" ? "accent" : "neutral"} dot={tone === "glow"}>
            {JOURNAL_KIND_LABEL[e.kind]}
          </Badge>
          {e.pinned && (
            <span className="text-ink-muted" aria-label="Pinned">
              <Svg size={13}>{paths.pin}</Svg>
            </span>
          )}
          {e.favourite && (
            <span className="text-[#F5B544]" aria-label="Favourite">
              <Svg size={13}>{paths.star}</Svg>
            </span>
          )}
        </span>
        <span className="text-[12px] font-medium text-ink-muted">{when(e.createdAt)}</span>
      </div>
      {e.title && <h3 className="font-display text-[16px] font-bold text-ink">{e.title}</h3>}
      {first && <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap text-[14px] leading-relaxed text-ink/85">{first}</p>}
      {e.due && <p className={`mt-1.5 text-[12px] font-semibold ${e.doneAt ? "text-ok" : "text-ink-muted"}`}>{e.doneAt ? "Done" : `Due ${dueLabel(e.due)}`}</p>}
      {e.tags.length > 0 && (
        <p className="mt-2 flex flex-wrap gap-1.5">
          {e.tags.map((t) => (
            <span key={t} className="rounded-full bg-ink/[0.06] px-2 py-0.5 text-[12px] font-semibold text-ink-muted">
              #{t}
            </span>
          ))}
        </p>
      )}
      <p className="mt-2 text-[12px] text-ink-muted">{meta}</p>
    </Link>
  );
}
