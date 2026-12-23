"use client";
// What every Spaces screen shares, kept for the whole app: your conversations,
// who is online, your settings, what you may start; and the banner and tone
// when a message arrives while you are somewhere else.
import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { CHAT_PREFS_DEFAULT, isQuiet, type ChatPrefs, type ConversationDetailDto, type ConversationSummaryDto, type OnlineDto } from "@daveup/shared";
import { api } from "@/lib/api";
import { useRealtime, useRealtimeEvent } from "@/lib/realtime";
import { useSession } from "@/lib/session";
import { messageSound, setSounds, wakeSound } from "@/lib/sounds";
import { hasOrganization } from "../nav";
import { shortWhen, time } from "../chat/kit";
import { ConvAv } from "./faces";
import { Btn, Ic, IconBtn, PresenceProvider } from "./kit";

export interface Reminder {
  meetingId: string;
  title: string;
  startsAt: string;
  minutes: number;
  /** Only to see what one looks like. */
  preview?: boolean;
}

interface Live {
  list: ConversationSummaryDto[];
  loaded: boolean;
  failed: boolean;
  reload: () => Promise<ConversationSummaryDto[]>;
  /** Change one conversation here before the server answers. */
  patch: (id: string, p: Partial<ConversationSummaryDto>) => void;
  can: { lead: boolean; admin: boolean };
  prefs: ChatPrefs;
  /** Show the meeting reminder banner. */
  showReminder: (r: Reminder) => void;
  setPrefs: (p: Partial<ChatPrefs>) => Promise<void>;
  seen: OnlineDto;
  online: boolean;
  /** The conversation on screen says so, so its messages raise no banner. */
  setCurrent: (id: string | null) => void;
}
const Ctx = createContext<Live>({ list: [], loaded: false, failed: false, reload: async () => [], patch: () => {}, can: { lead: false, admin: false }, prefs: CHAT_PREFS_DEFAULT, showReminder: () => {}, setPrefs: async () => {}, seen: {}, online: true, setCurrent: () => {} });
export const useSpaces = () => useContext(Ctx);

const IDLE = 5 * 60_000;

export function SpacesProvider({ children }: { children: ReactNode }) {
  const { me } = useSession();
  const { epoch, send } = useRealtime();
  const router = useRouter();
  const on = hasOrganization(me) && !!me?.person.fullName && !me.personal;
  const myId = me?.person.id;
  const church = on ? me!.membership!.churchId : null;

  const [list, setList] = useState<ConversationSummaryDto[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [can, setCan] = useState({ lead: false, admin: false });
  const [prefs, setP] = useState<ChatPrefs>(CHAT_PREFS_DEFAULT);
  const [seen, setSeen] = useState<OnlineDto>({});
  const [online, setOnline] = useState(true);
  const [banner, setBanner] = useState<{ conv: ConversationSummaryDto; text: string } | null>(null);
  const current = useRef<string | null>(null);
  const org = useRef(church);
  org.current = church;

  const reload = useCallback(async () => {
    const asked = org.current;
    if (!asked) return [];
    try {
      const l = await api<ConversationSummaryDto[]>("/conversations");
      if (org.current !== asked) return [];
      setList(l);
      setLoaded(true);
      setFailed(false);
      return l;
    } catch {
      setFailed(true);
      return [];
    }
  }, []);

  // A different organization: nothing from the last one stays.
  useEffect(() => {
    setList([]);
    setLoaded(false);
    setSeen({});
    setCan({ lead: false, admin: false });
    if (!church) return;
    void reload();
    api<{ lead: boolean; admin: boolean }>("/spaces/can").then(setCan).catch(() => {});
    api<ChatPrefs>("/me/chat-prefs").then(setP).catch(() => {});
  }, [church, reload]);
  useEffect(() => {
    if (epoch > 1) void reload();
  }, [epoch, reload]);
  useEffect(() => setSounds(prefs.sounds), [prefs.sounds]);

  // ---- New messages ----
  const due = useRef<string[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prefsNow = useRef(prefs);
  prefsNow.current = prefs;
  const soon = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const ids = due.current.splice(0);
      const l = await reload();
      const p = prefsNow.current;
      for (const id of ids.reverse()) {
        const c = l.find((x) => x.id === id);
        if (!c?.lastMessage || !c.lastMessage.senderName || c.lastMessage.senderName === "You") continue;
        if (isQuiet(p) || (c.mentioned ? !p.mentions && (c.muted || c.notify !== "all") : c.muted || c.notify !== "all")) continue;
        if (c.kind === "direct" && !p.direct) continue;
        messageSound();
        if (current.current === id && document.visibilityState === "visible") return;
        const who = c.lastMessage.senderName.split(" ")[0];
        setBanner({ conv: c, text: c.kind === "direct" ? c.lastMessage.preview : `${who}: ${c.lastMessage.preview}` });
        return;
      }
    }, 250);
  }, [reload]);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  useRealtimeEvent((e) => {
    if (e.type === "message" && e.senderId && e.senderId !== myId && !e.threadId) due.current.push(e.conversationId);
    if (e.type === "message" || e.type === "conversation" || e.type === "read" || e.type === "message.changed" || e.type.startsWith("call.")) soon();
  });
  useEffect(() => {
    if (!banner) return;
    const t = setTimeout(() => setBanner(null), 4800);
    return () => clearTimeout(t);
  }, [banner]);

  // ---- Meeting reminders ----
  const [reminder, showReminder] = useState<Reminder | null>(null);
  useRealtimeEvent((e) => {
    if (e.type !== "meeting.soon" || isQuiet(prefsNow.current)) return;
    messageSound();
    showReminder({ meetingId: e.meetingId, title: e.title, startsAt: e.startsAt, minutes: e.minutes });
  });
  useEffect(() => {
    if (!reminder) return;
    const t = setTimeout(() => showReminder(null), 14_000);
    return () => clearTimeout(t);
  }, [reminder]);

  // ---- Online and away ----
  useEffect(() => {
    if (!church || !epoch) return;
    let idle: ReturnType<typeof setTimeout> | undefined;
    let away = false;
    const say = (v: boolean) => {
      if (v !== away) send({ type: "away", away: (away = v) });
    };
    const active = () => {
      clearTimeout(idle);
      if (document.visibilityState !== "visible") return say(true);
      say(false);
      idle = setTimeout(() => say(true), IDLE);
    };
    const look = () => document.visibilityState === "visible" && api<OnlineDto>("/presence").then(setSeen).catch(() => {});
    active();
    void look();
    const every = setInterval(look, 60_000);
    const back = () => {
      active();
      void look();
    };
    window.addEventListener("pointerdown", active);
    window.addEventListener("keydown", active);
    document.addEventListener("visibilitychange", back);
    return () => {
      clearTimeout(idle);
      clearInterval(every);
      window.removeEventListener("pointerdown", active);
      window.removeEventListener("keydown", active);
      document.removeEventListener("visibilitychange", back);
    };
  }, [church, epoch, send, prefs.online]);

  useEffect(() => {
    const net = () => setOnline(navigator.onLine);
    net();
    window.addEventListener("online", net);
    window.addEventListener("offline", net);
    window.addEventListener("pointerdown", wakeSound);
    return () => {
      window.removeEventListener("online", net);
      window.removeEventListener("offline", net);
      window.removeEventListener("pointerdown", wakeSound);
    };
  }, []);

  const setPrefs = useCallback(
    async (p: Partial<ChatPrefs>) => {
      const was = prefsNow.current;
      setP({ ...was, ...p });
      try {
        setP(await api<ChatPrefs>("/me/chat-prefs", { method: "PATCH", body: p }));
      } catch (e) {
        setP(was);
        throw e;
      }
    },
    [],
  );
  const patch = useCallback((id: string, p: Partial<ConversationSummaryDto>) => setList((l) => l.map((c) => (c.id === id ? { ...c, ...p } : c))), []);
  const setCurrent = useCallback((id: string | null) => {
    current.current = id;
    setBanner((b) => (b && b.conv.id === id ? null : b));
  }, []);
  const stateOf = useCallback((id: string) => (id === myId ? null : (seen[id]?.state ?? null)), [seen, myId]);
  const value = useMemo(() => ({ list, loaded, failed, reload, patch, can, prefs, showReminder, setPrefs, seen, online, setCurrent }), [list, loaded, failed, reload, patch, can, prefs, setPrefs, seen, online, setCurrent]);

  return (
    <Ctx.Provider value={value}>
      <PresenceProvider value={stateOf}>
        {children}
        {reminder && (
          <ReminderBanner
            r={reminder}
            onClose={() => showReminder(null)}
            onOpen={() => {
              showReminder(null);
              if (!reminder.preview) router.push(`/messages/meetings/${reminder.meetingId}`);
            }}
          />
        )}
        {banner && (
            <div className="sp" style={{ position: "fixed", inset: "0 0 auto", height: 0, width: "auto", overflow: "visible", zIndex: 75, background: "transparent" }}>
              <button
                type="button"
                className="sp-ban"
                style={{ maxWidth: 480, margin: "0 auto" }}
                onClick={() => {
                  setBanner(null);
                  router.push(`/messages/${banner.conv.id}`);
                }}
              >
                <ConvAv c={banner.conv} s={40} />
                <span className="mid">
                  <b>{banner.conv.spaceName ?? banner.conv.title}</b>
                  <small>{banner.text}</small>
                </span>
              </button>
            </div>
        )}
      </PresenceProvider>
    </Ctx.Provider>
  );
}

function ReminderBanner({ r, onOpen, onClose }: { r: Reminder; onOpen: () => void; onClose: () => void }) {
  const left = r.minutes === 0 ? "Starting now" : r.minutes === 1440 ? "In 1 day" : `In ${r.minutes === 60 ? "1 hour" : `${r.minutes} minutes`}`;
  return (
    <div className="sp" style={{ position: "fixed", inset: "0 0 auto", height: 0, width: "auto", overflow: "visible", zIndex: 90, background: "transparent" }}>
      <div className="sp-ban" role="status" style={{ maxWidth: 480, margin: "0 auto" }}>
        <span className="sp-av" style={{ width: 40, height: 40, background: "var(--br)", color: "#fff" }}>
          <Ic n="bell" s={20} />
        </span>
        <span className="mid">
          <b>{r.title}</b>
          <small>
            {left} · {time(r.startsAt)}
          </small>
        </span>
        <Btn small onClick={onOpen}>{r.preview ? "OK" : "Open"}</Btn>
        <IconBtn n="x" s={18} label="Close reminder" onClick={onClose} />
      </div>
    </div>
  );
}

/** "Online now", "Away", or when they were last here. Null when they, or you, keep it private. */
export function useSeen(personId: string | null | undefined): string | null {
  const s = useSpaces().seen[personId ?? ""];
  if (!s) return null;
  if (s.state !== "offline") return s.state === "online" ? "Online" : "Away";
  const mins = Math.round((Date.now() - new Date(s.seenAt).getTime()) / 60_000);
  return `Last seen ${mins < 60 ? `${Math.max(mins, 1)} min ago` : mins < 12 * 60 ? `${Math.round(mins / 60)} hr ago` : new Date(s.seenAt).toDateString() === new Date().toDateString() ? `at ${time(s.seenAt)}` : shortWhen(s.seenAt)}`;
}

/** Open (or start) your chat with someone. */
export function useDirect() {
  const router = useRouter();
  return useCallback(
    async (personId: string, after = "") => {
      const c = await api<ConversationDetailDto>("/conversations/direct", { method: "POST", body: { personId } });
      router.push(`/messages/${c.id}${after}`);
      return c.id;
    },
    [router],
  );
}
