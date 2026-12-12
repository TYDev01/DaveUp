// The year wrap-up is read from the journal, so the Journal lock covers it too.
import type { ReactNode } from "react";
import { JournalLockGate } from "@/lib/journalLock";

export default function WrapLayout({ children }: { children: ReactNode }) {
  return <JournalLockGate>{children}</JournalLockGate>;
}
