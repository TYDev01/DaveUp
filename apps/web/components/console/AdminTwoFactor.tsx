"use client";
// Organization settings: require two-factor sign-in of every administrator.
import Link from "next/link";
import type { AdminTwoFactorDto, MeDto } from "@daveup/shared";
import { Card, Eyebrow } from "@/components/ui";
import { api, useAction, useApi } from "@/lib/api";

export function AdminTwoFactor({ me }: { me: MeDto }) {
  const s = useApi<AdminTwoFactorDto>("/admin/two-factor");
  const { busy, error, run } = useAction();
  if (!s.data) return null;
  const { required, admins } = s.data;
  const without = admins.filter((a) => !a.on);
  const toggle = () => {
    if (!required && without.length && !confirm(`${without.map((a) => a.fullName).join(", ")} will not be able to use administrator tools until they turn it on. Continue?`)) return;
    void run(async () => s.setData(await api<AdminTwoFactorDto>("/admin/two-factor", { method: "PUT", body: { required: !required } })));
  };
  return (
    <Card className="mb-4">
      <Eyebrow className="mb-1">Security</Eyebrow>
      <div className="flex items-start gap-4 pt-2">
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold text-ink">Administrators need two-factor sign-in</p>
          <p className="text-[14px] text-ink-muted">
            {admins.length - without.length} of {admins.length} {admins.length === 1 ? "administrator has" : "administrators have"} it on.{without.length > 0 && ` Without it: ${without.map((a) => a.fullName).join(", ")}.`}
          </p>
          {!me.person.twoFactor && (
            <Link href="/account/two-factor" className="mt-1 inline-block text-[14px] font-semibold text-brand hover:underline">
              Turn it on for yourself first
            </Link>
          )}
          {error && <p className="mt-1 text-[14px] text-danger">{error}</p>}
        </div>
        <button
          role="switch"
          aria-checked={required}
          aria-label="Administrators need two-factor sign-in"
          disabled={busy || (!required && !me.person.twoFactor)}
          onClick={toggle}
          className={`relative mt-1 h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-50 ${required ? "bg-brand" : "bg-surface-line"}`}
        >
          <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-card shadow transition-all ${required ? "left-[22px]" : "left-0.5"}`} />
        </button>
      </div>
    </Card>
  );
}
