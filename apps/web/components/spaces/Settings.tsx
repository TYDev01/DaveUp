"use client";
// Your own chat settings: what alerts you, and what others see about you.
import { useState } from "react";
import type { ChatPrefs } from "@daveup/shared";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Err, Note, Set, Sheet, Toggle } from "./kit";
import { useSpaces } from "./live";

function Prefs({ items }: { items: readonly (readonly [keyof ChatPrefs, string, string])[] }) {
  const { prefs, setPrefs } = useSpaces();
  const [error, setError] = useState<string | null>(null);
  return (
    <>
      <Err>{error}</Err>
      {items.map(([k, title, sub]) => (
        <Toggle key={k} title={title} sub={sub} on={prefs[k]} onChange={(v) => void setPrefs({ [k]: v }).catch((e: Error) => setError(e.message))} />
      ))}
    </>
  );
}

export function NotifySettings() {
  const { can } = useSpaces();
  return (
    <Sheet title="Notifications">
      <Set>
        <Prefs
          items={[
            ["sounds", "Sounds", "Message tones and call ringing"],
            ["mentions", "Mentions", "Always tell me when I am mentioned"],
            ["direct", "Direct messages", "Messages sent only to me"],
            ["meetings", "Meeting reminders", "20 minutes before a meeting starts"],
            ["quiet", "Quiet hours", "Pause alerts from 10 PM to 6 AM"],
            ...(can.lead || can.admin ? [["brief", "Weekly leader brief", "Monday morning, on plans with leader insight"] as const] : []),
          ]}
        />
      </Set>
    </Sheet>
  );
}

export function PrivacySettings() {
  const { me, reload } = useSession();
  const [error, setError] = useState<string | null>(null);
  return (
    <Sheet title="Privacy">
      <Err>{error}</Err>
      <Set>
        <Prefs
          items={[
            ["online", "Show when I am online", "People see Online or Last seen next to my name"],
            ["receipts", "Read receipts", "Show when I have read a message, and see when others have"],
          ]}
        />
        <Toggle
          title="Show my birthday and anniversary"
          sub="Leaders can send greetings on the day"
          on={!!me?.person.birthdayVisible}
          onChange={(birthdayVisible) =>
            void api("/me", { method: "PATCH", body: { birthdayVisible } })
              .then(reload)
              .catch((e: Error) => setError(e.message))
          }
        />
      </Set>
      <Note style={{ margin: "12px 6px 0" }}>If you hide your online status you also stop seeing other people&apos;s.</Note>
    </Sheet>
  );
}
