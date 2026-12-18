"use client";
// For you: the verse of the day, its settings, sharing, images and the invite.
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { VERSE_TOPICS, verseFor, verseRef, withName, type VersePrefsDto, type VerseTopic } from "@daveup/shared";
import { api, useApi } from "@/lib/api";
import { CARD_DESIGNS, CARD_SIZES, drawCard, loadCardFonts } from "@/lib/verseCard";
import { useSession } from "@/lib/session";
import { Box, Btn, Check, Go, Input, Loading, Root, Sub, TextBtn, TextLink, copyText, shareOrCopy, useMsg } from "./kit";

const today = () => new Date().toLocaleDateString("en-CA");
const OFF: VersePrefsDto = { named: false, name: "", topics: [], originalOnly: false };

/** Today's verse as this person chose to see it. Offline, it shows the original wording. */
function useVerse() {
  const prefs = useApi<VersePrefsDto>("/verse");
  const [orig, setOrig] = useState(false);
  const p = prefs.data ?? (prefs.error ? OFF : null);
  return useMemo(() => {
    if (!p) return null;
    const v = verseFor(today(), p.topics);
    const canName = p.named && !p.originalOnly && !!p.name;
    const named = canName && !orig;
    return {
      v,
      prefs: p,
      canName,
      named,
      name: named ? p.name : "",
      text: withName(v.text, named ? p.name : null),
      ref: named ? `${verseRef(v)}, personalized from the KJV. Not a Bible translation.` : `${verseRef(v)}, KJV`,
      swap: named ? "Show original KJV" : "Show with my name",
      flip: () => setOrig((o) => !o),
      chapter: `/resources/bible/${v.slug}/${v.chapter}?v=${v.verse}`,
    };
  }, [p, orig]);
}

export function ForYou() {
  const v = useVerse();
  const { me } = useSession();
  const [invite, setInvite] = useState(false);
  useEffect(() => setInvite(localStorage.getItem("daveup.inviteCard") !== "off"), []);
  return (
    <Root tab="you">
      {!v ? (
        <Loading />
      ) : (
        <>
          <Box className="verse">
            <div className="rs-eye" style={{ letterSpacing: "1.5px" }}>{v.canName ? "Your verse today" : "Verse today"}</div>
            <div style={{ fontSize: 23, fontWeight: 800, lineHeight: 1.4 }}>{v.text}</div>
            <div className="rs-mut">{v.ref}</div>
            {v.prefs.topics.length > 0 && <div style={{ fontWeight: 600 }}>Chosen for your topic: {v.v.topic}</div>}
            {v.prefs.originalOnly && <div className="rs-mut">Your organization shows verses in their original wording.</div>}
            <div className="rs-g2">
              <Go href={v.chapter} kind="line">Read chapter</Go>
              <Go href="/resources/share">Share</Go>
            </div>
            {v.canName ? <TextBtn onClick={v.flip}>{v.swap}</TextBtn> : <span style={{ height: 6 }} />}
          </Box>
          <TextLink href="/resources/verse">Verse settings</TextLink>
          <Box>
            <div className="rs-lead" style={{ fontSize: 16 }}>DaveUp Community</div>
            <div className="rs-mut">Suggest ideas, ask and answer questions, and see what&apos;s new, with everyone on DaveUp.</div>
            <div className="rs-g2">
              <Go href="/community">Open Community</Go>
              <Go href="/announcements" kind="line">Announcements</Go>
            </div>
          </Box>
          {invite && (
            <Box>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div className="rs-lead" style={{ fontSize: 16 }}>Invite friends</div>
                <button
                  type="button"
                  aria-label="Dismiss invite card"
                  style={{ width: 44, height: 44, display: "flex", alignItems: "center", justifyContent: "center" }}
                  onClick={() => {
                    localStorage.setItem("daveup.inviteCard", "off");
                    setInvite(false);
                  }}
                >
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--t2)" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                </button>
              </div>
              <div className="rs-mut">Share DaveUp with someone you know.</div>
              <Go href="/resources/invite" kind="line">Invite friends</Go>
            </Box>
          )}
          {me?.membership?.isAdmin && me.membership.status === "approved" && <OrgWording off={v.prefs.originalOnly} />}
        </>
      )}
    </Root>
  );
}

/** Administrators: whether members see their name in the verse. */
function OrgWording({ off }: { off: boolean }) {
  const [personal, setPersonal] = useState(!off);
  const m = useMsg();
  return (
    <>
      <h2>Administrators only</h2>
      <Box>
        <Check
          on={personal}
          disabled={m.busy}
          set={(on) =>
            void m.run(async () => {
              await api("/verse/organization", { method: "PUT", body: { personal: on } });
              setPersonal(on);
              return on ? "Members can see their name in the verse." : "Members now see the original wording only.";
            })
          }
        >
          Let members see their name in the daily verse
        </Check>
        {m.view}
      </Box>
    </>
  );
}

export function VerseSettings() {
  const router = useRouter();
  const prefs = useApi<VersePrefsDto>("/verse");
  const [f, setF] = useState<VersePrefsDto | null>(null);
  const m = useMsg();
  useEffect(() => {
    if (prefs.data) setF((x) => x ?? prefs.data);
  }, [prefs.data]);
  const save = (topics: VerseTopic[]) =>
    m.run(async () => {
      await api("/verse", { method: "PUT", body: { named: f!.named, name: f!.name.trim() || null, topics } });
      router.push("/resources");
    });
  return (
    <Sub back="/resources" title="Verse settings">
      {!f ? (
        prefs.error ? <Box>{prefs.error.message}</Box> : <Loading />
      ) : (
        <>
          {f.originalOnly ? (
            <Box>Your organization shows verses in their original wording.</Box>
          ) : (
            <>
              <Check on={f.named} set={(named) => setF({ ...f, named })}>Put my name in my verse</Check>
              <Input label="Name on my verse" value={f.name} maxLength={40} disabled={!f.named} onChange={(e) => setF({ ...f, name: e.target.value })} />
            </>
          )}
          <h2>Topics</h2>
          {VERSE_TOPICS.map((t) => {
            const on = f.topics.includes(t);
            return (
              <button key={t} type="button" className="rs-opt" style={{ minHeight: 44 }} aria-pressed={on} onClick={() => setF({ ...f, topics: on ? f.topics.filter((x) => x !== t) : [...f.topics, t] })}>
                {t} <small>{on ? "Selected" : ""}</small>
              </button>
            );
          })}
          {m.view}
          <Btn disabled={m.busy} onClick={() => void save(f.topics)}>Save</Btn>
          <TextBtn disabled={m.busy} onClick={() => void save([])}>Use the general daily verse</TextBtn>
        </>
      )}
    </Sub>
  );
}

export function ShareVerse() {
  const v = useVerse();
  const m = useMsg();
  const text = v ? `${v.text}\n${v.ref}\nDaveUp` : "";
  return (
    <Sub back="/resources" title="Share verse">
      {!v ? (
        <Loading />
      ) : (
        <>
          <Box className="share">
            <div style={{ fontSize: 22, lineHeight: 1.45, fontWeight: 800 }}>{v.text}</div>
            <div className="rs-mut">{v.ref}</div>
            <div style={{ fontSize: 15, fontWeight: 800, color: "var(--rac)", letterSpacing: ".5px" }}>DaveUp</div>
          </Box>
          {v.canName && <TextBtn onClick={() => (v.flip(), m.say(""))}>{v.swap}</TextBtn>}
          {m.view}
          <Btn onClick={() => void shareOrCopy({ text }, text, "This device has no share menu, so the verse was copied.").then((t) => m.say(t))}>Share</Btn>
          <div className="rs-g2">
            <Go href="/resources/images" kind="line">Designs and download</Go>
            <Btn kind="line" onClick={() => void copyText(text).then((ok) => m.say(ok ? "Verse and reference copied." : "Copying is blocked here. Select the text and copy it.", !ok))}>Copy text</Btn>
          </div>
          <TextLink href="/resources/invite">Invite friends to DaveUp</TextLink>
        </>
      )}
    </Sub>
  );
}

export function VerseImages() {
  const v = useVerse();
  const m = useMsg();
  const [style, setStyle] = useState(0);
  const [size, setSize] = useState(0);
  const [fonts, setFonts] = useState(false);
  const cache = useRef(new Map<string, string>());
  useEffect(() => void loadCardFonts().then(() => setFonts(true)), []);
  const back = { back: "/resources/share", title: "Verse images" };
  if (!v || !fonts) return <Sub {...back}><Loading /></Sub>;

  const url = (d: (typeof CARD_DESIGNS)[number], s: (typeof CARD_SIZES)[number][0], scale: number) => {
    const key = [d, s, scale, v.text].join("|");
    if (!cache.current.has(key)) cache.current.set(key, drawCard(d, s, v.text, v.ref, v.name, scale).toDataURL("image/png"));
    return cache.current.get(key)!;
  };
  const design = CARD_DESIGNS[style]!;
  const [sz, label, px] = CARD_SIZES[size]!;
  const fileName = `daveup-${v.v.slug}-${v.v.chapter}-${v.v.verse}-${design}-${sz}.png`.toLowerCase();
  const blob = () => new Promise<Blob>((ok, no) => drawCard(design, sz, v.text, v.ref, v.name, 1).toBlob((b) => (b ? ok(b) : no(new Error("no image"))), "image/png"));
  const download = () =>
    m.run(async () => {
      const href = URL.createObjectURL(await blob());
      Object.assign(document.createElement("a"), { href, download: fileName }).click();
      setTimeout(() => URL.revokeObjectURL(href), 10_000);
      return "Download requested. If nothing saves, press and hold the picture.";
    });
  const share = () =>
    m.run(async () => {
      const files = [new File([await blob()], fileName, { type: "image/png" })];
      if (!navigator.canShare?.({ files })) return "This device cannot share pictures from here. Download the image instead.";
      await navigator.share({ files }).catch(() => {});
    });
  return (
    <Sub {...back} eyebrow={verseRef(v.v)}>
      <div className="rs-preview">
        <img src={url(design, sz, 0.5)} alt={`${design} design. ${v.text} ${v.ref}`} />
      </div>
      <div className="rs-sm">{design} · {label} · {px} PNG</div>
      <Btn disabled={m.busy} onClick={() => void download()}>Download image</Btn>
      {m.view}
      <h2>Design</h2>
      <div className="rs-g3">
        {CARD_DESIGNS.map((d, i) => (
          <button key={d} type="button" className="rs-design" aria-pressed={i === style} aria-label={`${d} design`} onClick={() => (setStyle(i), m.say(""))}>
            <img src={url(d, "Square", 0.2)} alt="" />
            <span>{d}</span>
          </button>
        ))}
      </div>
      <h2>Size</h2>
      <div className="rs-g2">
        {CARD_SIZES.map(([id, l], i) => (
          <button key={id} type="button" className="rs-design" aria-pressed={i === size} onClick={() => (setSize(i), m.say(""))}>
            {l}
          </button>
        ))}
      </div>
      {v.prefs.named && !v.prefs.originalOnly && v.prefs.name && <Check on={v.named} set={v.flip}>Show my name in the verse</Check>}
      <Btn kind="line" disabled={m.busy} onClick={() => void share()}>Share image</Btn>
    </Sub>
  );
}

export function InviteFriends() {
  const m = useMsg();
  const [link, setLink] = useState("");
  useEffect(() => setLink(window.location.origin), []);
  const text = `Join me on DaveUp. ${link}`;
  return (
    <Sub back="/resources" title="Invite friends">
      <div className="rs-mut" style={{ fontSize: 14 }}>Send a link and choose who receives it.</div>
      <Box>
        <div className="rs-eye">Your message</div>
        <div style={{ fontSize: 16, fontWeight: 700 }}>Join me on DaveUp.</div>
        <div style={{ fontSize: 14, fontWeight: 700, color: "var(--rac)" }}>{link.replace(/^https?:\/\//, "")}</div>
      </Box>
      {m.view}
      <Btn onClick={() => void shareOrCopy({ text: "Join me on DaveUp.", url: link }, text, "This device has no share menu, so the invite was copied.").then((t) => m.say(t))}>Share invite</Btn>
      <Btn kind="line" onClick={() => void copyText(link).then((ok) => m.say(ok ? "Invite link copied." : "Copying is blocked here. Select the link and copy it.", !ok))}>Copy link</Btn>
      <Box>
        <div>DaveUp does not read your contacts or send messages for you.</div>
        <div className="rs-mut">This invites a friend to DaveUp. It does not add them to your organization or groups.</div>
      </Box>
    </Sub>
  );
}
