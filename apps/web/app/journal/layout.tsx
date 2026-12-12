// Every journal page sits behind the Journal lock, when it is turned on.
import type { ReactNode } from "react";
import { JournalLockGate } from "@/lib/journalLock";

export default function JournalLayout({ children }: { children: ReactNode }) {
  return <JournalLockGate>{children}</JournalLockGate>;
}
