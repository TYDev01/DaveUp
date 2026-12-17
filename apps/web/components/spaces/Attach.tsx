"use client";
// The plus beside the words: photos, files, one Journal entry, a resource, a
// voice note, a meeting, a link.
import { useEffect, useRef, useState } from "react";
import { JOURNAL_KIND_LABEL, type ConversationDetailDto, type CourseListDto, type JournalListDto, type MessageDto, type ResourceListDto } from "@daveup/shared";
import { api, useApi } from "@/lib/api";
import { useRealtime } from "@/lib/realtime";
import { useCalls } from "../call/CallProvider";
import { MessageMembers } from "./Compose";
import { nameOf } from "./faces";
import { Btn, Empty, Err, Ic, Li, Set, Sheet, Skel, Tabs, useClose, useLayers, type IcName } from "./kit";
import { useSpaces } from "./live";
import { AskPanel } from "./Questions";
import { clock, shortDay } from "./Bubble";

export function ShareSheet({ conv, threadId, onFiles, onLink }: { conv: ConversationDetailDto; threadId?: string; onFiles: (files: File[], voiceSeconds?: number) => void; onLink: () => void }) {
  const close = useClose();
  const { open } = useLayers();
  const { features } = useRealtime();
  const { can } = useSpaces();
  const calls = useCalls();
  const photo = useRef<HTMLInputElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const space = !!conv.spaceId;
  const then = (el: React.ReactNode) => () => {
    close();
    open(() => el);
  };
  const take = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = [...(e.target.files ?? [])];
    e.target.value = "";
    if (list.length) onFiles(list);
    close();
  };
  return (
    <Sheet title="Share">
      <input ref={photo} type="file" accept="image/*" multiple hidden onChange={take} aria-label="Choose photos" />
      <input ref={file} type="file" multiple hidden onChange={take} aria-label="Choose files" />
      <Set>
        {features?.files !== false && <Li icon="image" title="Photo" sub="From your library" onClick={() => photo.current?.click()} />}
        {features?.files !== false && <Li icon="file" title="File" sub="Documents, PDFs and more" onClick={() => file.current?.click()} />}
        <Li icon="edit" title="Journal entry" sub="Share one entry. The rest stays private" onClick={then(<EntryPicker id={conv.id} threadId={threadId} />)} />
        <Li icon="bookm" title="Resource" sub="Books, guides and courses" onClick={then(<ResourcePicker id={conv.id} threadId={threadId} />)} />
        {features?.files !== false && <Li icon="mic" title="Voice note" sub="Record a short message" onClick={then(<VoiceSheet onDone={(f, s) => onFiles([f], s)} />)} />}
        {space && !threadId && can.lead && features?.calls && conv.canStartCall && !conv.activeCall && (
          <Li
            icon="video"
            title="Start a meeting"
            sub="Invite this space"
            onClick={() => {
              close();
              calls.request(conv.id, "video", nameOf(conv), false);
            }}
          />
        )}
        {space && !threadId && conv.canManage && <Li icon="heart" title="Check-in" sub="Ask a question. Only leaders see answers" onClick={then(<AskPanel id={conv.id} name={nameOf(conv)} />)} />}
        {space && !threadId && conv.canManage && <Li icon="send" title="Message members" sub="Post here, send as DMs, or both" onClick={then(<MessageMembers spaceId={conv.spaceId!} />)} />}
        <Li
          icon="link"
          title="Link"
          sub="Paste a web address"
          onClick={() => {
            close();
            setTimeout(onLink, 60);
          }}
        />
      </Set>
    </Sheet>
  );
}

function useCard(id: string) {
  const close = useClose();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const share = async (body: object) => {
    if (busy) return;
    setBusy(true);
    try {
      await api<MessageDto>(`/conversations/${id}/cards`, { method: "POST", body });
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not share it");
      setBusy(false);
    }
  };
  return { share, error };
}
const Hint = ({ children }: { children: string }) => <p style={{ margin: "0 4px 12px", color: "var(--t2)", fontSize: 14, lineHeight: 1.4 }}>{children}</p>;

function EntryPicker({ id, threadId }: { id: string; threadId?: string }) {
  const j = useApi<JournalListDto>("/journal");
  const card = useCard(id);
  return (
    <Sheet title="Share from Journal">
      <Hint>Only the entry you pick is shared, as a copy. Your original and the rest of your Journal stay private to you.</Hint>
      <Err>{card.error ?? j.error?.message}</Err>
      {!j.data ? (
        !j.error && <Skel n={3} />
      ) : !j.data.entries.length ? (
        <Empty n="edit" title="No entries yet">What you write in your Journal can be shared from here.</Empty>
      ) : (
        <Set>
          {j.data.entries.map((e) => (
            <Li key={e.id} icon="edit" title={e.title || e.body.split("\n")[0]!.slice(0, 80) || JOURNAL_KIND_LABEL[e.kind]} sub={`${JOURNAL_KIND_LABEL[e.kind]} · ${shortDay(e.createdAt)}`} onClick={() => void card.share({ type: "entry", entryId: e.id, threadId: threadId ?? null })} />
          ))}
        </Set>
      )}
    </Sheet>
  );
}

function ResourcePicker({ id, threadId }: { id: string; threadId?: string }) {
  const r = useApi<ResourceListDto>("/resources");
  const t = useApi<CourseListDto>("/training");
  const card = useCard(id);
  const [tab, setTab] = useState<"library" | "courses">("library");
  const items: { id: string; icon: IcName; title: string; sub: string; href: string }[] =
    tab === "library"
      ? (r.data?.resources ?? []).map((x) => ({ id: x.id, icon: "bookm", title: x.title, sub: x.category, href: `/resources/library/${x.id}` }))
      : (t.data?.courses ?? []).filter((c) => c.published).map((x) => ({ id: x.id, icon: "brief", title: x.title, sub: "Course", href: `/resources/academy/${x.id}` }));
  const src = tab === "library" ? r : t;
  return (
    <Sheet title="Share a resource">
      <Hint>A link to the resource is shared. Anyone in this chat who may see it can open it.</Hint>
      <Tabs items={[["library", "Library"], ["courses", "Courses"]]} value={tab} onChange={setTab} style={{ margin: "0 0 12px" }} />
      <Err>{card.error ?? src.error?.message}</Err>
      {!src.data ? (
        !src.error && <Skel n={3} />
      ) : !items.length ? (
        <Empty n="bookm" title="Nothing to share yet">What your organization adds to Resources will show up here.</Empty>
      ) : (
        <Set>
          {items.map((x) => (
            <Li key={x.id} icon={x.icon} title={x.title} sub={x.sub} onClick={() => void card.share({ type: "resource", title: x.title.slice(0, 160), sub: x.sub.slice(0, 120), href: x.href, threadId: threadId ?? null })} />
          ))}
        </Set>
      )}
    </Sheet>
  );
}

const VOICE_MAX = 10 * 60;
export function VoiceSheet({ onDone }: { onDone: (file: File, seconds: number) => void }) {
  const close = useClose();
  const rec = useRef<MediaRecorder | null>(null);
  const parts = useRef<Blob[]>([]);
  const keep = useRef(false);
  const done = useRef(onDone);
  done.current = onDone;
  const started = useRef(0);
  const [sec, setSec] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let gone = false;
    let stream: MediaStream | null = null;
    void (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") throw new Error("This browser cannot record voice notes.");
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (gone) return stream.getTracks().forEach((t) => t.stop());
        const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t));
        const r = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
        rec.current = r;
        r.ondataavailable = (e) => e.data.size && parts.current.push(e.data);
        r.onstop = () => {
          stream?.getTracks().forEach((t) => t.stop());
          if (!keep.current) return;
          const mime = (r.mimeType || "audio/webm").split(";")[0]!;
          const ext = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm";
          done.current(new File(parts.current, `Voice note.${ext}`, { type: mime }), Math.max(1, Math.round((Date.now() - started.current) / 1000)));
        };
        started.current = Date.now();
        r.start(1000);
        setReady(true);
      } catch (e) {
        if (gone) return;
        const name = (e as DOMException).name;
        setError(name === "NotAllowedError" ? "DaveUp may not use your microphone. Allow it in your browser's settings for this site, then try again." : name === "NotFoundError" ? "No microphone was found on this device." : (e as Error).message);
      }
    })();
    return () => {
      gone = true;
      if (rec.current?.state === "recording") rec.current.stop();
      else stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  const send = () => {
    keep.current = true;
    if (rec.current?.state === "recording") rec.current.stop();
    close();
  };
  const now = useRef(send);
  now.current = send;
  useEffect(() => {
    if (!ready) return;
    const t = setInterval(() => {
      const s = Math.floor((Date.now() - started.current) / 1000);
      setSec(s);
      if (s >= VOICE_MAX) now.current();
    }, 250);
    return () => clearInterval(t);
  }, [ready]);
  return (
    <Sheet title="Voice note">
      {error ? (
        <Empty n="mic" title="Cannot record" action={<Btn alt onClick={close}>Close</Btn>}>{error}</Empty>
      ) : (
        <>
          <div style={{ textAlign: "center", padding: "6px 0 4px" }}>
            <div className={ready ? "sp-pulse" : undefined} style={{ width: 84, height: 84, borderRadius: "50%", background: "var(--br)", color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", margin: "6px auto 12px" }}>
              <Ic n="mic" s={34} />
            </div>
            <b style={{ fontSize: 28, fontVariantNumeric: "tabular-nums" }} role="timer">{clock(sec)}</b>
            <p style={{ color: "var(--t2)", fontSize: 14, margin: "6px 0 18px" }}>{ready ? "Recording. Tap Send when you are done." : "Waiting for your microphone…"}</p>
          </div>
          <div style={{ display: "flex", gap: 10 }}>
            <Btn half alt onClick={close}>Cancel</Btn>
            <Btn half disabled={!ready} onClick={send}>Send</Btn>
          </div>
        </>
      )}
    </Sheet>
  );
}
