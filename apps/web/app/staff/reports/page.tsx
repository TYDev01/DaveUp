"use client";
import type { ReportDto } from "@daveup/shared";
import { StaffScreen } from "@/components/staff/StaffShell";
import { ReportList } from "@/components/together/Reports";
import { ErrorText, H1, Loading } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";
import { useStaffGuard } from "@/lib/session";

export default function StaffReports() {
  const { ready } = useStaffGuard("mod");
  const res = useApi<ReportDto[]>(ready ? "/staff/reports" : null);
  const { busy, error, run } = useAction();
  if (!ready) return <Loading />;
  return (
    <StaffScreen>
      <H1 sub="Open reports first. The person reported is never told who sent it.">Reports</H1>
      <ErrorText>{error ?? res.error?.message}</ErrorText>
      {res.loading ? <Loading /> : res.data && <ReportList rows={res.data} busy={busy} onHandled={(r, handled) => void run(async () => res.setData(await api<ReportDto[]>(`/staff/reports/${r.id}`, { method: "PUT", body: { handled } })))} />}
    </StaffScreen>
  );
}
