"use client";
// Your private chat with DaveUp Support. Open to everyone signed in, with or
// without an organization; replies are also announced by email.
import { Loading, Screen } from "@/components/ui";
import { useGuard } from "@/lib/session";
import { SupportThread } from "@/components/support/Support";

export default function SupportPage() {
  const { me, ready } = useGuard("person");
  if (!ready || !me) return <Loading />;
  const member = me.membership?.status === "approved" && me.membership.churchStatus !== "suspended";
  return (
    <Screen nav={member} fill>
      <SupportThread backHref={member ? "/messages" : "/home"} />
    </Screen>
  );
}
