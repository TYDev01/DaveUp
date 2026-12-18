"use client";
// Accept an invitation to join a Network, from the link in the email. The
// person must be signed in and an administrator of the organization that
// joins; they pick which of their organizations it is for.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { MeDto, NetworkInviteLookupDto } from "@daveup/shared";
import { AuthScreen, Button, Card, ErrorText, H1, LinkButton, Loading } from "@/components/ui";
import { rememberNetworkInvite } from "@/components/OrgSwitcher";
import { api, useAction } from "@/lib/api";
import { useSession } from "@/lib/session";

export default function NetworkJoin() {
  const router = useRouter();
  const { me, loading } = useSession();
  const [token, setToken] = useState<string | null>(null);
  const [invite, setInvite] = useState<NetworkInviteLookupDto | null>(null);
  const { busy, error, run } = useAction();

  useEffect(() => {
    if (loading) return;
    const t = new URLSearchParams(window.location.search).get("token");
    if (!t) return void router.replace("/home");
    if (!me) {
      rememberNetworkInvite(t);
      router.replace("/signin");
      return;
    }
    if (!me.person.fullName) {
      rememberNetworkInvite(t);
      router.replace("/profile");
      return;
    }
    setToken(t);
    void run(async () => setInvite(await api<NetworkInviteLookupDto>(`/network/invites/lookup?token=${encodeURIComponent(t)}`)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, me]);

  if (loading || !me || (!invite && !error)) return <Loading />;

  const adminOf = me.memberships.filter((m) => m.isAdmin && m.status === "approved");
  const accept = (churchId: string) =>
    run(async () => {
      if (me.membership?.churchId !== churchId) await api<MeDto>("/me/organization", { method: "POST", body: { churchId } });
      await api("/network/invites/accept", { method: "POST", body: { token } });
      window.location.assign("/admin/network");
    });

  return (
    <AuthScreen>
      <H1 sub={invite ? `${invite.networkName} invites ${invite.orgName} to its network on DaveUp.` : undefined}>Join a network</H1>
      <ErrorText>{error}</ErrorText>
      {invite && invite.status !== "pending" ? (
        <Card tone="soft">
          <p className="text-[15px] text-ink">
            {invite.status === "accepted" ? "This invitation has already been accepted." : invite.status === "expired" ? "This invitation has expired." : "This invitation was cancelled."} Ask {invite.networkName} for a new one if you need it.
          </p>
        </Card>
      ) : invite ? (
        <>
          <Card className="mb-4">
            <ul className="list-disc space-y-1.5 pl-5 text-[15px] text-ink">
              <li>Your organization stays its own: members, spaces, join code and administrators stay the same.</li>
              <li>Your leader seats come from the network{invite.seats ? ` (${invite.seats} to start)` : ""}. For more, you ask its owner.</li>
              <li>{invite.networkName} sees your seat count and member total only, never journals, prayer requests, assessment answers or messages.</li>
              <li>You can ask to leave later. If the owner approves, you keep everything and move to Basic.</li>
            </ul>
          </Card>
          {adminOf.length === 0 ? (
            <Card tone="soft">
              <p className="text-[15px] text-ink">You are not an administrator of an organization on DaveUp. Ask an administrator of {invite.orgName} to open this link, or register your organization first.</p>
              <div className="mt-3">
                <LinkButton href="/register-church" variant="secondary">
                  Register an organization
                </LinkButton>
              </div>
            </Card>
          ) : (
            <div className="space-y-2">
              <p className="text-[14px] font-semibold text-ink-muted">Which organization is joining?</p>
              {adminOf.map((m) => (
                <Button key={m.churchId} full variant={adminOf.length === 1 ? "primary" : "secondary"} disabled={busy} onClick={() => void accept(m.churchId)}>
                  Join as {m.churchName}
                </Button>
              ))}
            </div>
          )}
        </>
      ) : null}
    </AuthScreen>
  );
}
