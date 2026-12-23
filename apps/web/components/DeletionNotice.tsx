"use client";
// Shown at the top of every screen while the account waits to be deleted.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "@/lib/session";

export function DeletionNotice() {
  const { me } = useSession();
  const path = usePathname();
  const due = me?.person.deletionDueAt;
  if (!due || path === "/account/data") return null;
  return (
    <p role="status" className="shrink-0 bg-danger-soft px-4 py-2 text-center text-[14px] text-danger-dark">
      Your account will be deleted on {new Date(due).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}.{" "}
      <Link href="/account/data" className="whitespace-nowrap font-bold underline">
        Keep my account
      </Link>
    </p>
  );
}
