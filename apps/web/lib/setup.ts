import { ORG_TYPE_INFO, plural, type OrgSetupDto, type SetupStepKey } from "@daveup/shared";

/** Title and link of each setup step, in the organization's own words. */
export function stepInfo(s: OrgSetupDto, key: SetupStepKey): { title: string; href: string } {
  const w = ORG_TYPE_INFO[s.orgType].words;
  const org = "Organization";
  switch (key) {
    case "profile":
      return { title: `${org} profile`, href: "/admin/setup/profile" };
    case "plan":
      return { title: "Plan", href: "/admin/billing" };
    case "admins":
      return { title: "Add leaders and administrators", href: "/admin/members" };
    case "structure":
      return { title: `${plural(w.department)} and ${plural(w.cell).toLowerCase()}`, href: "/admin/setup/structure" };
    case "content":
      return { title: s.orgType === "church" ? "Theology and content" : "Your own content", href: "/resources/teach" };
    case "disciplers":
      return { title: `Approve your first ${plural(w.discipler).toLowerCase()}`, href: "/admin/approvals" };
    case "invite":
      return { title: `Invite ${plural(w.disciple === "Disciple" ? "member" : w.disciple.toLowerCase())}`, href: "/admin#invite" };
  }
}

export const setupDone = (s: OrgSetupDto) => s.steps.filter((x) => x.done).length;
export const setupComplete = (s: OrgSetupDto) => s.steps.every((x) => x.done || x.optional);
export const minutesLeft = (s: OrgSetupDto) => s.steps.filter((x) => !x.done).reduce((t, x) => t + x.minutes, 0);
