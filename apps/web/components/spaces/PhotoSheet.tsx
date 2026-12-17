"use client";
// Your photo, or a space's: take one, choose one, or pick an illustration.
import { useEffect, useRef, useState } from "react";
import type { SpaceDto } from "@daveup/shared";
import { api } from "@/lib/api";
import { useAvatars } from "@/lib/avatars";
import { useSession } from "@/lib/session";
import { Btn, Err, Li, Set, Sheet, useClose } from "./kit";
import { useSpaces } from "./live";

const SIZE = 512;
const COLORS = [["#123585", "#5B8CFF"], ["#0B1A44", "#01FDFF"], ["#2A1F6B", "#5B8CFF"], ["#123585", "#9DB8FF"], ["#0E2A5E", "#3EE0C8"], ["#3A2A78", "#C7B6FF"], ["#1D3B8F", "#F6D365"], ["#0A1330", "#5B8CFF"]] as const;
const SHAPES = [
  '<circle cx="64" cy="64" r="26" fill="#fff" opacity=".2"/><circle cx="96" cy="92" r="40" fill="#fff" opacity=".12"/>',
  '<path d="M0 84q32-28 64 0t64 0v44H0z" fill="#fff" opacity=".2"/><circle cx="92" cy="40" r="16" fill="#fff" opacity=".25"/>',
  '<rect x="30" y="30" width="68" height="68" rx="20" fill="#fff" opacity=".18" transform="rotate(18 64 64)"/>',
  '<path d="M64 20l12 30 32 2-25 20 9 32-28-18-28 18 9-32-25-20 32-2z" fill="#fff" opacity=".22"/>',
  '<circle cx="44" cy="52" r="22" fill="#fff" opacity=".2"/><circle cx="84" cy="80" r="30" fill="#fff" opacity=".14"/>',
  '<path d="M0 100L50 40l30 36 20-22 28 46z" fill="#fff" opacity=".2"/>',
  '<circle cx="64" cy="64" r="44" fill="none" stroke="#fff" stroke-width="10" opacity=".22"/>',
  '<path d="M20 64h88M64 20v88" stroke="#fff" stroke-width="12" stroke-linecap="round" opacity=".2"/>',
];
const art = (i: number) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 128 128"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${COLORS[i]![0]}"/><stop offset="1" stop-color="${COLORS[i]![1]}"/></linearGradient></defs><rect width="128" height="128" fill="url(#g)"/>${SHAPES[i]}</svg>`)}`;

/** The middle square, made small before it is sent. */
async function square(src: string): Promise<Blob> {
  const img = new Image();
  await new Promise<void>((ok, bad) => {
    img.onload = () => ok();
    img.onerror = () => bad(new Error("That picture could not be opened. Try a JPEG or PNG."));
    img.src = src;
  });
  const s = Math.min(img.width, img.height);
  const c = document.createElement("canvas");
  c.width = c.height = SIZE;
  c.getContext("2d")!.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, SIZE, SIZE);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.86));
  if (!blob) throw new Error("That picture could not be prepared.");
  return blob;
}

function PhotoSheet({ title, path, has, onDone }: { title: string; path: string; has: boolean; onDone: () => Promise<unknown> }) {
  const close = useClose();
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const [touch, setTouch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setTouch(window.matchMedia("(pointer: coarse)").matches), []);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await onDone();
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the picture");
      setBusy(false);
    }
  };
  const put = (src: string) =>
    run(async () => {
      const res = await fetch(`/api${path}`, { method: "PUT", body: await square(src), headers: { "content-type": "image/jpeg" }, credentials: "same-origin" });
      if (res.ok) return;
      const j = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      throw new Error(j?.error?.message ?? "Could not save the picture. Please try again.");
    });
  const take = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    const url = URL.createObjectURL(f);
    void put(url).finally(() => URL.revokeObjectURL(url));
  };
  return (
    <Sheet title={title}>
      <input ref={camera} type="file" accept="image/*" capture="user" hidden onChange={take} />
      <input ref={library} type="file" accept="image/*" hidden onChange={take} />
      <Err>{error}</Err>
      <Set>
        {touch && <Li icon="camera" title="Take a photo" disabled={busy} onClick={() => camera.current?.click()} />}
        <Li icon="image" title="Choose from library" disabled={busy} onClick={() => library.current?.click()} />
      </Set>
      <p className="sp-lbl" style={{ margin: "16px 4px 8px" }}>Or pick an illustration</p>
      <div className="sp-swg" aria-busy={busy}>
        {SHAPES.map((_, i) => (
          <button key={i} type="button" aria-label={`Illustration ${i + 1}`} disabled={busy} onClick={() => void put(art(i))}>
            {/* eslint-disable-next-line @next/next/no-img-element -- drawn here */}
            <img src={art(i)} alt="" />
          </button>
        ))}
      </div>
      {has && (
        <Btn danger alt disabled={busy} style={{ marginTop: 14 }} onClick={() => void run(() => api(path, { method: "DELETE" }))}>
          Remove photo
        </Btn>
      )}
    </Sheet>
  );
}

export function SpacePhotoSheet({ s, onSaved }: { s: SpaceDto; onSaved: () => Promise<void> }) {
  const { reload } = useSpaces();
  return <PhotoSheet title="Space photo" path={`/spaces/${s.id}/photo`} has={!!s.photoVersion} onDone={() => Promise.all([onSaved(), reload()])} />;
}
export function MyPhotoSheet() {
  const { me, reload } = useSession();
  const { refresh } = useAvatars();
  return <PhotoSheet title="Profile photo" path="/me/avatar" has={!!me?.person.avatarVersion} onDone={() => Promise.all([reload(), refresh()])} />;
}
