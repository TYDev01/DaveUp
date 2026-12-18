"use client";
// Account settings: install DaveUp on this device, and push notifications for
// this device. Always here, also for people who closed the card on Home.
import { useState } from "react";
import type { MeDto } from "@daveup/shared";
import { ErrorText } from "@/components/ui";
import { api } from "@/lib/api";
import { useInstall, usePush, type InstallState, type PushState } from "@/lib/pwa";

const INSTALL_TEXT: Record<InstallState, string> = {
  installed: "You are using the installed app.",
  prompt: "Add DaveUp to this device. It opens full screen, like an app.",
  ios: "In Safari, tap Share, then Add to Home Screen.",
  "in-app": "Open this page in your phone's browser (Safari or Chrome) to add DaveUp to your Home Screen.",
  "android-menu": "Open your browser's menu (⋮) and tap Install app or Add to Home screen.",
  none: "Open daveup.app on your phone to add it to your Home Screen.",
};

const PUSH_TEXT: Record<Exclude<PushState, "on" | "off">, string> = {
  unsupported: "This browser can't show notifications. Use Chrome, Edge, Firefox or Safari.",
  "needs-install": "On iPhone and iPad, add DaveUp to your Home Screen first, then open it from there and turn notifications on here.",
  "server-off": "Notifications on this device are not available yet.",
  blocked: "Notifications are blocked for DaveUp in this browser. Allow them in the browser's site settings, then come back.",
};

export function AppSettings({ me }: { me: MeDto }) {
  const { state: install, install: runInstall } = useInstall();
  const push = usePush(me.person.id);
  const [testMsg, setTestMsg] = useState<string | null>(null);
  const [testErr, setTestErr] = useState<string | null>(null);

  return (
    <div className="space-y-4">
      <div>
        <span className="block text-[16px] font-semibold text-ink">DaveUp app</span>
        <span className="block text-[14px] text-ink-muted">{install ? INSTALL_TEXT[install] : "Checking this device…"}</span>
        {install === "prompt" && (
          <button type="button" onClick={() => void runInstall()} className="mt-2 rounded-xl bg-brand px-4 py-2 text-[15px] font-bold text-white hover:opacity-90">
            Install DaveUp
          </button>
        )}
      </div>

      <div>
        <label className="flex items-start gap-3">
          <input
            type="checkbox"
            role="switch"
            className="mt-1 h-5 w-5 shrink-0 accent-brand"
            checked={push.state === "on"}
            disabled={push.busy || (push.state !== "on" && push.state !== "off")}
            onChange={(e) => {
              setTestMsg(null);
              void (e.target.checked ? push.enable() : push.disable());
            }}
          />
          <span>
            <span className="block text-[16px] font-semibold text-ink">Notifications on this device</span>
            <span className="block text-[14px] text-ink-muted">
              {push.state === null
                ? "Checking this device…"
                : push.state === "on" || push.state === "off"
                  ? "Messages, mentions, requests and reminders, as they happen. Sounds, mentions and quiet hours follow your Spaces settings."
                  : PUSH_TEXT[push.state]}
            </span>
          </span>
        </label>
        <ErrorText>{push.error}</ErrorText>
        {push.state === "on" && (
          <p className="mt-2 pl-8 text-[14px]">
            <button
              type="button"
              className="font-semibold text-brand hover:underline"
              onClick={() => {
                setTestMsg(null);
                setTestErr(null);
                api("/push/test", { method: "POST" })
                  .then(() => setTestMsg("Sent. It should appear in a few seconds."))
                  .catch((e: Error) => setTestErr(e.message));
              }}
            >
              Send a test notification
            </button>
            {testMsg && <span className="ml-2 text-ink-muted">{testMsg}</span>}
          </p>
        )}
        <ErrorText>{testErr}</ErrorText>
      </div>
    </div>
  );
}
