"use client";
// An invitation from an organization, opened from the link in its email.
// Works signed out: people can say no without making an account.
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { naira, type InviteLookupDto, type MeDto } from "@daveup/shared";
import { rememberMemberInvite, switchOrganization } from "@/components/OrgSwitcher";
import { AuthScreen, Button, Card, ErrorText, H1, LinkButton, Loading } from "@/components/ui";
import { api, useAction } from "@/lib/api";
import { nextStep, useSession } from "@/lib/session";

export default function JoinInvite() {
  const router = useRouter();
  const { me, loading } = useSession();
  const [token, setToken] = useState("");
  const [invite, setInvite] = useState<InviteLookupDto | null>(null);
  const [declined, setDeclined] = useState(false);
  const { busy, error, run } = useAction();

  useEffect(() => {
    if (loading) return;
    const t = new URLSearchParams(window.location.search).get("token");
    if (!t) return void router.replace("/start");
    setToken(t);
    void run(async () => setInvite(await api<InviteLookupDto>(`/invites/lookup?token=${encodeURIComponent(t)}`)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, me?.person.id]);

  if (loading || (!invite && !error)) return <Loading />;
  if (!invite)
    return (
      <AuthScreen>
        <H1>Invitation</H1>
        <ErrorText>{error}</ErrorText>
        <LinkButton href={nextStep(me)} variant="secondary">
          {me ? "Go to DaveUp" : "Sign in"}
        </LinkButton>
      </AuthScreen>
    );
  const org = invite.churchName;
  if (declined)
    return (
      <AuthScreen>
        <H1 sub={`${org} can't invite this email address again. You can still join later with its organization code.`}>All right, no thanks</H1>
        <LinkButton href={nextStep(me)} variant="secondary">
          {me ? "Go to DaveUp" : "Sign in"}
        </LinkButton>
      </AuthScreen>
    );

  const go = (to: "/signup" | "/signin" | "/profile") => {
    rememberMemberInvite(token);
    router.push(to);
  };
  const accept = () =>
    run(async () => {
      if (!me!.person.fullName) return go("/profile");
      const after = await api<MeDto>("/invites/accept", { method: "POST", body: { token } });
      // A full load, so everything starts fresh in the new organization.
      window.location.assign(nextStep(after));
    });
  const decline = () => {
    if (!confirm(`Say no to ${org}? It won't be able to invite this email address again.`)) return;
    void run(async () => {
      await api("/invites/decline", { method: "POST", body: { token } });
      setDeclined(true);
    });
  };
  const churchId = me?.memberships.find((m) => m.churchName === org && m.churchCity === invite.churchCity)?.churchId;
  const direct = invite.forYou && !invite.accessFee;

  return (
    <AuthScreen>
      <H1 sub={invite.churchCity}>{org} invites you to join</H1>
      {!me ? (
        <>
          <p className="mb-6 text-[15px] text-ink-muted">
            Use the email address this was sent to, <span className="font-semibold text-ink">{invite.sentTo}</span>, and you are a member straight away.
          </p>
          <ErrorText>{error}</ErrorText>
          <div className="space-y-2">
            <Button full onClick={() => go("/signup")}>
              Create an account
            </Button>
            <Button full variant="secondary" onClick={() => go("/signin")}>
              I have an account
            </Button>
          </div>
        </>
      ) : invite.membership === "approved" ? (
        <>
          <p className="mb-6 text-[15px] text-ink-muted">You are already a member.</p>
          <ErrorText>{error}</ErrorText>
          <Button full disabled={busy} onClick={() => run(async () => (churchId ? switchOrganization(churchId) : router.replace(nextStep(me))))}>
            Open {org}
          </Button>
        </>
      ) : (
        <>
          {invite.accessFee && (
            <Card className="mb-4">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-[15px] font-semibold text-ink">Fee to join, paid once</p>
                <p className="text-[20px] font-extrabold text-ink">{naira(invite.accessFee.amountKobo)}</p>
              </div>
              <p className="mt-2 text-[14px] text-ink-muted">Paid to {org}. You pay on the next page, and an administrator reviews your request after that.</p>
              <p className="mt-3 whitespace-pre-line text-[14px] text-ink-muted">
                <span className="font-semibold text-ink">Refunds, handled by {org}:</span> {invite.accessFee.refundTerms}
              </p>
            </Card>
          )}
          <p className="mb-6 text-[15px] text-ink-muted">
            {invite.forYou ? (
              `Its administrators will see your name and contact details.`
            ) : (
              <>
                This was sent to <span className="font-semibold text-ink">{invite.sentTo}</span>. You are signed in as <span className="break-all font-semibold text-ink">{me.person.email ?? me.person.fullName}</span>, so an administrator has to approve you first.
              </>
            )}
          </p>
          <ErrorText>{error}</ErrorText>
          {invite.membership === "pending" && !direct ? (
            <LinkButton full href="/pending">
              You have asked to join. See your request
            </LinkButton>
          ) : (
            <Button full disabled={busy} onClick={accept}>
              {busy ? "Joining…" : invite.accessFee ? "Continue to payment" : direct ? `Join ${org}` : "Ask to join"}
            </Button>
          )}
        </>
      )}
      {invite.membership !== "approved" && (invite.forYou || !me) && (
        <Button full variant="ghost" className="mt-2" disabled={busy} onClick={decline}>
          No thanks
        </Button>
      )}
    </AuthScreen>
  );
}
