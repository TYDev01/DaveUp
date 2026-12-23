"use client";
import type { ReportDto } from "@daveup/shared";
import { ConsoleScreen } from "@/components/ConsoleShell";
import { ReportList } from "@/components/together/Reports";
import { ReportTabs } from "@/components/console/reports";
import { ErrorText, H1, Loading } from "@/components/ui";
import { useApi } from "@/lib/api";
import { useGuard } from "@/lib/session";

export default function ReceivedReports() {
  const { ready } = useGuard("admin");
  const res = useApi<ReportDto[]>(ready ? "/church/reports" : null);
  if (!ready || res.loading) return <Loading />;
  return (
    <ConsoleScreen>
      <ReportTabs />
      <H1 sub="Reports members chose to share with you. DaveUp Support has them too.">Sent by members</H1>
      <ErrorText>{res.error?.message}</ErrorText>
      {res.data && <ReportList rows={res.data} />}
    </ConsoleScreen>
  );
}
