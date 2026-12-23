"use client";
// Strips at the top of every screen, for things a person must not miss.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "@/lib/session";

export function Notices() {
  const { me } = useSession();
  const path = usePathname();
  const due = me?.person.deletionDueAt;
  const needed = me?.twoFactorNeeded;
  return (
    <>
      {due && path !== "/account/data" && (
        <p role="status" className="shrink-0 bg-danger-soft px-4 py-2 text-center text-[14px] text-danger-dark">
          Your account will be deleted on {new Date(due).toLocaleDateString("en-GB", { day: "numeric", month: "long" })}.{" "}
          <Link href="/account/data" className="whitespace-nowrap font-bold underline">
            Keep my account
          </Link>
        </p>
      )}
      {needed && path !== "/account/two-factor" && (
        <p role="status" className="shrink-0 bg-warn-soft px-4 py-2 text-center text-[14px] text-warn">
          {needed === "DaveUp" ? "Your staff tools" : "Your administrator tools"} need two-factor sign-in.{" "}
          <Link href="/account/two-factor" className="whitespace-nowrap font-bold underline">
            Turn it on
          </Link>
        </p>
      )}
    </>
  );
}
