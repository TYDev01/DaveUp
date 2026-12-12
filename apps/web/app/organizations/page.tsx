"use client";
// Your organizations, as a page: where "Organization" in the bar leads during
// personal use. The same choices as the sheet on Home.
import { H1, Loading, Screen } from "@/components/ui";
import { OrgOptions } from "@/components/OrgSwitcher";
import { useGuard } from "@/lib/session";

export default function OrganizationsPage() {
  const { me, ready } = useGuard("person");
  if (!ready || !me) return <Loading />;
  return (
    <Screen nav narrow>
      <H1 sub={me.personal ? "You are in personal use: just you and DaveUp. Pick an organization to open it." : "Switch to another organization, or join one."}>Switch organization</H1>
      <OrgOptions me={me} />
    </Screen>
  );
}
