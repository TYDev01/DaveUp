"use client";
// Spaces. The list stays put on the left; what you open sits beside it, or
// covers it on a phone.
import { usePathname } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useCalls } from "@/components/call/CallProvider";
import { SpacesHome } from "@/components/spaces/Home";
import { useSpaces } from "@/components/spaces/live";
import { Loading, Screen } from "@/components/ui";
import { useGuard } from "@/lib/session";

const UUID = /^\/messages\/([0-9a-f-]{36})/;

export default function SpacesLayout({ children }: { children: ReactNode }) {
  const { ready } = useGuard("member");
  const path = usePathname();
  const { reload } = useSpaces();
  const calls = useCalls();
  // Coming back to Spaces brings the list up to date.
  useEffect(() => {
    if (ready) void reload();
  }, [ready, reload]);
  if (!ready) return <Loading />;
  const open = path !== "/messages";
  return (
    <Screen fill nav={!open && !calls.active}>
      <div className="sp">
        <div className={`sp-split${open ? " open" : ""}`}>
          <div className="sp-left">
            <SpacesHome selectedId={UUID.exec(path)?.[1] ?? null} />
          </div>
          <div className="sp-right">{children}</div>
        </div>
      </div>
    </Screen>
  );
}
