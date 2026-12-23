"use client";
// Storage: how full it is, where it goes, and the largest files to remove.
// Opened from Plan and billing.
import { useState } from "react";
import { STORAGE_PACK_GB, STORAGE_PACK_MONTH_KOBO, naira, storageSize, type BillingDto, type NetworkDto, type StorageDto, type StorageFileDto } from "@daveup/shared";
import { ConsoleScreen } from "@/components/ConsoleShell";
import { fmtDate, StorageBar } from "@/components/console/billing";
import { FileGlyph } from "@/components/chat/kit";
import { Button, Card, ErrorText, Eyebrow, H1, LinkButton, Loading, TopBar } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

const files = (n: number) => (n === 1 ? "1 file" : `${n.toLocaleString()} files`);

export default function Storage() {
  const { ready } = useGuard("admin");
  const res = useApi<StorageDto>(ready ? "/admin/storage" : null);
  const network = useApi<NetworkDto>(ready ? "/network" : null);
  const billing = useApi<BillingDto>(ready ? "/billing" : null);
  const { busy, error, run } = useAction();
  const [asking, setAsking] = useState<string | null>(null);
  if (!ready || (res.loading && !res.data)) return <Loading />;
  const s = res.data;

  const remove = (f: StorageFileDto) =>
    run(async () => {
      await api(`/messages/${f.messageId}`, { method: "DELETE" });
      setAsking(null);
      await res.reload();
    });
  const rows = s
    ? [
        ...s.spaces.map((x) => ({ key: x.id, name: x.name, bytes: x.bytes, files: x.files })),
        { key: "library", name: "Library and Academy", ...s.library },
        { key: "chats", name: "Direct and group chats", ...s.chats },
      ]
        .filter((r) => r.files > 0)
        .sort((a, b) => b.bytes - a.bytes)
    : [];
  // Plans arranged with DaveUp are changed with DaveUp, not at checkout.
  const b = billing.data;
  const arranged = b?.status === "granted" || (!!network.data && network.data.role !== "none");

  return (
    <ConsoleScreen narrow>
      <TopBar back="/admin/billing" title="Storage" />
      <H1 sub="Files shared in your spaces and chats, and your own Library and Academy files. Members' journal files are theirs and do not count.">Storage</H1>
      <ErrorText>{res.error?.message ?? error}</ErrorText>
      {s && (
        <>
          <Card className="mb-4">
            <StorageBar use={s} />
            <p className="mt-2 text-[14px] text-ink-muted">
              When storage is full, no new files can be shared. Messages still work, and nothing is deleted.
              {s.packs > 0 && ` This includes ${s.packs * STORAGE_PACK_GB} GB of extra storage.`}
            </p>
            {s.limitBytes !== null && b && network.data && (
              <div className="mt-4">
                {arranged ? (
                  <LinkButton href={`/admin/billing/talk?plan=${b.plan}`} variant="secondary">Talk to us about more storage</LinkButton>
                ) : (
                  <LinkButton href="/admin/billing/change?for=storage">Add storage</LinkButton>
                )}
                {!arranged && <p className="mt-2 text-[14px] text-ink-muted">{STORAGE_PACK_GB} GB for {naira(STORAGE_PACK_MONTH_KOBO)} a month.</p>}
              </div>
            )}
          </Card>

          <Card className="mb-4">
            <Eyebrow className="mb-1">Where it goes</Eyebrow>
            {rows.length === 0 ? (
              <p className="py-2 text-[15px] text-ink-muted">No files yet.</p>
            ) : (
              <ul className="divide-y divide-surface-line">
                {rows.map((r) => (
                  <li key={r.key} className="flex items-baseline justify-between gap-3 py-3">
                    <span className="min-w-0">
                      <span className="block truncate text-[15px] font-semibold text-ink">{r.name}</span>
                      <span className="text-[13px] text-ink-muted">{files(r.files)}</span>
                    </span>
                    <span className="shrink-0 text-[15px] font-bold text-ink">{storageSize(r.bytes)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {s.largest.length > 0 && (
            <Card className="mb-6">
              <Eyebrow className="mb-1">Largest files</Eyebrow>
              <p className="text-[14px] text-ink-muted">From the spaces you are in. Private chats and other spaces show only as totals above.</p>
              <ul className="divide-y divide-surface-line">
                {s.largest.map((f) => (
                  <li key={f.id} className="py-3">
                    <div className="flex items-center gap-3">
                      <FileGlyph mime={f.mime} />
                      <div className="min-w-0 flex-1">
                        <a href={f.url} className="block truncate text-[15px] font-semibold text-ink hover:underline">{f.name}</a>
                        <p className="truncate text-[13px] text-ink-muted">{f.place} · {f.uploaderName} · {fmtDate(f.createdAt)}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="text-[15px] font-bold text-ink">{storageSize(f.size)}</p>
                        {f.messageId ? (
                          asking !== f.id && (
                            <button type="button" className="min-h-[32px] text-[14px] font-semibold text-danger" onClick={() => setAsking(f.id)} aria-label={`Delete ${f.name}`}>
                              Delete
                            </button>
                          )
                        ) : (
                          <p className="text-[13px] text-ink-muted">Shared in several places</p>
                        )}
                      </div>
                    </div>
                    {asking === f.id && (
                      <div className="mt-3 rounded-2xl border border-surface-line bg-surface p-4">
                        <p className="text-[15px] text-ink">Delete this file for everyone in {f.place}? It cannot be brought back.</p>
                        <div className="mt-3 flex flex-wrap gap-3">
                          <Button variant="danger" disabled={busy} onClick={() => void remove(f)}>Delete file</Button>
                          <Button variant="secondary" onClick={() => setAsking(null)}>Keep it</Button>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
    </ConsoleScreen>
  );
}
