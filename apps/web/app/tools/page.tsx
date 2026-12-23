"use client";
// Tools (Dv.html "tools", in its later, leaner form): things to do and manage
// that are not a tab of their own. Leaders and administrators see their part too.
import { useApi } from "@/lib/api";
import type { QuestionDto, RelationshipDto } from "@daveup/shared";
import { Loading, Screen } from "@/components/ui";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Ic, Li, Sec, Set, useLayers, type IcName } from "@/components/spaces/kit";
import { NotifySettings, PrivacySettings } from "@/components/spaces/Settings";
import { useSpaces } from "@/components/spaces/live";
import { useGuard } from "@/lib/session";

const T = ({ i, t, s, href, onClick }: { i: IcName; t: string; s: string; href?: string; onClick?: () => void }) => <Li icon={i} title={t} sub={s} href={href} onClick={onClick} end={<Ic n="chev" s={18} />} />;

export default function Tools() {
  const { me, ready } = useGuard("library");
  const { open } = useLayers();
  const { can } = useSpaces();
  const member = ready && me?.membership?.status === "approved" && me.membership.churchStatus !== "suspended";
  const rels = useApi<RelationshipDto[]>(member ? "/relationships" : null);
  const asked = useApi<QuestionDto[]>(member ? "/questions" : null);
  if (!ready || !me) return <Loading />;

  const mine = (rels.data ?? []).find((r) => r.myRole === "disciple" && r.status === "active");
  const admin = !!member && !!me.membership?.isAdmin;
  const leads = admin || can.lead || me.disciplerStatus === "approved";
  const waiting = (asked.data ?? []).filter((q) => !q.closed && !q.mine && !q.canManage).length;
  const year = new Date().getFullYear() - (new Date().getMonth() === 0 ? 1 : 0);

  return (
    <Screen fill nav>
      <div className="sp">
        <div className="sp-view">
          <div className="sp-pad" />
          <div className="sp-top big">
            <div className="sp-ttl">
              <span className="sp-eb">{member ? me.membership!.churchName : "Personal use"}</span>
              <h1 className="sp-h1">Tools</h1>
            </div>
            <ThemeToggle />
          </div>
          <div className="sp-scroll">
            <div className="sp-wide" style={{ paddingBottom: 40 }}>
              {member && (
                <>
                  <Sec>Care and community</Sec>
                  <Set>
                    {leads && <T i="pulse" t="Leader insight" s="Who has gone quiet, and what is waiting for you" href="/insight" />}
                    <T i="cake" t="Celebrations" s="Birthdays and anniversaries" href="/celebrations" />
                    <T i="heart" t="Check-ins" s={waiting ? `${waiting} waiting for your answer` : leads ? "Ask members how they are" : "Answer when a leader asks"} href="/messages/check-ins" />
                  </Set>
                  <Sec>Together</Sec>
                  <Set>
                    <T i="cal" t="Calendar" s="Meetings, events, tasks and celebrations" href="/calendar" />
                    <T i="video" t="Meetings and events" s="Calls, scheduled meetings and official events" href="/messages/meetings" />
                  </Set>
                  <Sec>Messages</Sec>
                  <Set>
                    <T i="edit" t="Drafts and scheduled" s="Finish or time your messages" href="/messages/drafts" />
                    <T i="mark" t="Favourites" s="Saved messages and chats" href="/messages/saved" />
                    <T i="file" t="Files" s="Shared in your spaces" href="/messages/files" />
                    <T i="arch" t="Archived" s="Left, ended and archived spaces" href="/messages/archived" />
                  </Set>
                  <Sec>Growth</Sec>
                  <Set>
                    <T i="flag" t="My growth plan" s={mine ? "Your focus and weekly check-in" : "Find a discipler to start one"} href={mine ? `/relationships/${mine.id}#plan` : "/disciplers"} />
                    <T i="check" t="Assessment" s="12 short rounds, results and compare" href="/assessments" />
                  </Set>
                </>
              )}
              <Sec>Personal</Sec>
              <Set>
                <T i="users" t="DaveUp Community" s="Ideas, help, chat and what's new" href="/community" />
                <T i="mega" t="Announcements" s="Updates from DaveUp" href="/announcements" />
                <T i="clock" t="Reminders" s="Alarms and quiet reminders" href="/reminders" />
                <T i="smile" t="Year wrap-up" s={`Your ${year} in numbers`} href="/wrap" />
              </Set>
              {admin && (
                <>
                  <Sec>Organization</Sec>
                  <Set>
                    <T i="pulse" t="Organization overview" s="Members, cells and who needs attention" href="/admin" />
                    <T i="check" t="Approvals" s="New members and discipler requests" href="/admin/approvals" />
                    <T i="users" t="Members" s="Search, roles, remove" href="/admin/members" />
                    <T i="users" t="Cells" s="Groups, leaders and members" href="/admin/cells" />
                    <T i="file" t="Plan and billing" s="Leaders, members and payments" href="/admin/billing" />
                    <T i="file" t="Paid access" s="Payout account, fee to join and payments" href="/admin/access" />
                    <T i="tool" t="Organization settings" s="Invite link, search listing, profile" href="/admin/settings" />
                  </Set>
                </>
              )}
              <Sec>Account</Sec>
              <Set>
                {member && (
                  <>
                    <T i="bell" t="Notifications" s="Sounds, mentions and quiet hours" onClick={() => open(() => <NotifySettings />)} />
                    <T i="lock" t="Privacy" s="Online status and read receipts" onClick={() => open(() => <PrivacySettings />)} />
                  </>
                )}
                <T i="users" t="My profile" s="Photo, name, title and birthday" href="/profile" />
                <T i="tool" t="Account settings" s="Organizations, email, blocked people" href="/account" />
                <T i="lock" t="Two-factor sign-in" s={me.person.twoFactor ? "On" : "Off. Add a second step when you sign in"} href="/account/two-factor" />
                <T i="file" t="Your data" s="Download a copy, or delete your account" href="/account/data" />
              </Set>
              {me.person.staff && (
                <>
                  <Sec>DaveUp staff</Sec>
                  <Set>
                    <T i="lock" t="Staff console" s="Organizations, verification and staff access" href="/staff" />
                  </Set>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </Screen>
  );
}
