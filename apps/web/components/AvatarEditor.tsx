"use client";
// "Your profile": add, change or remove your profile picture. The picture is
// placed in a circle (drag to move, slider or wheel to zoom), then cropped and
// shrunk in the browser, so only a small square image is uploaded.
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { AVATAR_MAX_BYTES, AVATAR_SIZE, type MeDto } from "@daveup/shared";
import { Button, ErrorText, Sheet } from "@/components/ui";
import { Avatar } from "@/components/home/line/model";
import { ApiError, api } from "@/lib/api";
import { useAvatars } from "@/lib/avatars";
import { useSession } from "@/lib/session";

/** The crop circle on screen, in CSS pixels. */
const VIEW = 260;
const MAX_ZOOM = 4;

interface Placement {
  zoom: number;
  /** Centre offset of the picture from the circle's centre, in screen pixels. */
  x: number;
  y: number;
}

/**
 * Choosing, placing and saving a profile picture, for any screen: `choose()`
 * opens the file picker, and `ui` (the hidden file input and the crop sheet)
 * must be rendered somewhere on the screen.
 */
export function useAvatarPicker(me: MeDto) {
  const { reload } = useSession();
  const { refresh } = useAvatars();
  const input = useRef<HTMLInputElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = (file: File | undefined) => {
    setError(null);
    if (!file) return;
    if (!file.type.startsWith("image/")) return setError("Choose a picture (JPEG, PNG, WebP or HEIC).");
    if (file.size > 25_000_000) return setError("That picture is too big. Choose one under 25 MB.");
    const url = URL.createObjectURL(file);
    const el = new Image();
    el.onload = () => setImg(el);
    el.onerror = () => {
      URL.revokeObjectURL(url);
      setError("That picture could not be opened. Try a JPEG or PNG.");
    };
    el.src = url;
  };

  const close = useCallback(() => {
    if (img) URL.revokeObjectURL(img.src);
    setImg(null);
    if (input.current) input.current.value = "";
  }, [img]);

  const afterChange = async () => {
    await reload();
    await refresh();
  };

  const upload = async (blob: Blob) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/me/avatar", { method: "PUT", body: blob, headers: { "content-type": blob.type }, credentials: "same-origin" });
      if (!res.ok) {
        const j = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
        throw new Error(res.status === 413 ? "That picture is too big." : j?.error?.message ?? "Could not save your picture. Please try again.");
      }
      await afterChange();
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save your picture");
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await api("/me/avatar", { method: "DELETE" });
      await afterChange();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not remove your picture");
    } finally {
      setBusy(false);
    }
  };

  const ui = (
    <>
      <input ref={input} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-label="Choose a profile picture" onChange={(e) => pick(e.target.files?.[0])} />
      {img && <CropSheet img={img} busy={busy} error={error} onCancel={close} onSave={(b) => void upload(b)} />}
    </>
  );

  return {
    has: !!me.person.avatarVersion,
    busy,
    /** Shown on the screen while the crop sheet is closed (the sheet shows its own). */
    error: img ? null : error,
    choose: () => input.current?.click(),
    remove: () => void remove(),
    ui,
  };
}

/** "Your profile": the picture with Add, Change and Remove. */
export function AvatarEditor({ me }: { me: MeDto }) {
  const pic = useAvatarPicker(me);
  const name = me.person.fullName ?? "You";
  return (
    <div className="mb-6 flex items-center gap-4">
      <Avatar name={name} seed={me.person.id} size={84} className="ring-2 ring-white/30" />
      <div className="min-w-0">
        <p className="text-[14px] font-semibold text-ink">Profile picture</p>
        <p className="mb-2 text-[13px] text-ink-muted">Shown to people in your organizations.</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={pic.choose} disabled={pic.busy} className="glass-pill min-h-[40px] rounded-full px-4 text-[14px] font-bold text-ink disabled:opacity-50">
            {pic.has ? "Change photo" : "Add photo"}
          </button>
          {pic.has && (
            <button type="button" onClick={pic.remove} disabled={pic.busy} className="min-h-[40px] rounded-full px-4 text-[14px] font-bold text-ink-muted hover:text-danger disabled:opacity-50">
              Remove
            </button>
          )}
        </div>
        <ErrorText>{pic.error}</ErrorText>
      </div>
      {pic.ui}
    </div>
  );
}

/** Your face with a camera badge: tap it to add or change your picture (Account). */
export function AvatarButton({ me, pic, size = 64 }: { me: MeDto; pic: ReturnType<typeof useAvatarPicker>; size?: number }) {
  return (
    <button
      type="button"
      onClick={pic.choose}
      disabled={pic.busy}
      aria-label={pic.has ? "Change profile picture" : "Add a profile picture"}
      className="group relative shrink-0 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-glow focus-visible:ring-offset-2 focus-visible:ring-offset-page disabled:opacity-60"
    >
      <Avatar name={me.person.fullName ?? "You"} seed={me.person.id} size={size} className="transition group-hover:brightness-90" />
      <span aria-hidden className="absolute -bottom-0.5 -right-0.5 flex h-7 w-7 items-center justify-center rounded-full border-2 border-[rgb(var(--c-page))] bg-white text-[#07090F] shadow-[0_2px_8px_rgb(0_0_0/0.35)]">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2l1.5-2h6L16.5 7h2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z" />
          <circle cx="12" cy="13" r="3.5" />
        </svg>
      </span>
    </button>
  );
}

function CropSheet({ img, busy, error, onCancel, onSave }: { img: HTMLImageElement; busy: boolean; error: string | null; onCancel: () => void; onSave: (b: Blob) => void }) {
  // At zoom 1 the picture just covers the circle.
  const cover = VIEW / Math.min(img.naturalWidth, img.naturalHeight);
  const [pos, setPos] = useState<Placement>({ zoom: 1, x: 0, y: 0 });
  const drag = useRef<{ id: number; x: number; y: number; from: Placement } | null>(null);

  /** Keep the circle covered: the picture may not be moved past its edges. */
  const clamp = useCallback(
    (p: Placement): Placement => {
      const zoom = Math.min(MAX_ZOOM, Math.max(1, p.zoom));
      const w = img.naturalWidth * cover * zoom;
      const h = img.naturalHeight * cover * zoom;
      const mx = (w - VIEW) / 2;
      const my = (h - VIEW) / 2;
      return { zoom, x: Math.max(-mx, Math.min(mx, p.x)), y: Math.max(-my, Math.min(my, p.y)) };
    },
    [img, cover],
  );

  const zoomTo = (zoom: number) => setPos((p) => clamp({ ...p, zoom, x: (p.x * zoom) / p.zoom, y: (p.y * zoom) / p.zoom }));

  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, from: pos };
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    setPos(clamp({ ...d.from, x: d.from.x + e.clientX - d.x, y: d.from.y + e.clientY - d.y }));
  };
  const up = () => (drag.current = null);

  // Zoom with the mouse wheel or trackpad (a passive React listener cannot stop the page scrolling).
  const view = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = view.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setPos((p) => {
        const zoom = Math.min(MAX_ZOOM, Math.max(1, p.zoom * Math.exp(-e.deltaY * 0.002)));
        return clamp({ zoom, x: (p.x * zoom) / p.zoom, y: (p.y * zoom) / p.zoom });
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [clamp]);

  const save = async () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = AVATAR_SIZE;
    const g = canvas.getContext("2d")!;
    g.imageSmoothingQuality = "high";
    // The part of the picture inside the circle, in the picture's own pixels.
    const scale = cover * pos.zoom;
    const side = VIEW / scale;
    const sx = img.naturalWidth / 2 - (VIEW / 2 + pos.x) / scale;
    const sy = img.naturalHeight / 2 - (VIEW / 2 + pos.y) / scale;
    g.fillStyle = "#ffffff"; // transparent PNGs get a white background
    g.fillRect(0, 0, AVATAR_SIZE, AVATAR_SIZE);
    g.drawImage(img, sx, sy, side, side, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
    const encode = (type: string, q: number) => new Promise<Blob | null>((res) => canvas.toBlob(res, type, q));
    let blob = await encode("image/webp", 0.86);
    // Older Safari cannot write WebP and hands back PNG: use JPEG there.
    if (!blob || blob.type !== "image/webp") blob = await encode("image/jpeg", 0.86);
    for (let q = 0.75; blob && blob.size > AVATAR_MAX_BYTES && q > 0.3; q -= 0.15) blob = await encode(blob.type, q);
    if (blob) onSave(blob);
  };

  const w = img.naturalWidth * cover * pos.zoom;
  const h = img.naturalHeight * cover * pos.zoom;
  return (
    <Sheet title="Profile picture" onClose={onCancel}>
      <div className="flex flex-col items-center pb-2">
        <div
          ref={view}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          style={{ width: VIEW, height: VIEW }}
          className="relative cursor-grab touch-none select-none overflow-hidden rounded-full bg-black/40 ring-2 ring-white/70 active:cursor-grabbing"
          role="img"
          aria-label="Your picture in the circle. Drag to move it."
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- a local preview of the chosen file */}
          <img
            src={img.src}
            alt=""
            draggable={false}
            style={{ width: w, height: h, left: (VIEW - w) / 2 + pos.x, top: (VIEW - h) / 2 + pos.y, maxWidth: "none" }}
            className="pointer-events-none absolute"
          />
        </div>
        <p className="mt-3 text-[13px] text-ink-muted">Drag to move. Zoom to fit your face in the circle.</p>
        <label className="mt-3 flex w-full max-w-[280px] items-center gap-3 text-[13px] font-semibold text-ink-muted">
          Zoom
          <input type="range" min={1} max={MAX_ZOOM} step={0.01} value={pos.zoom} onChange={(e) => zoomTo(Number(e.target.value))} className="flex-1 accent-[rgb(var(--c-glow))]" />
        </label>
        <ErrorText>{error}</ErrorText>
        <div className="mt-4 flex w-full gap-2">
          <Button type="button" variant="secondary" full onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" full onClick={() => void save()} disabled={busy}>
            {busy ? "Saving…" : "Use photo"}
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
