import type { Metadata } from "next";
import { CheckCertificate } from "@/components/resources/Certificate";

export const metadata: Metadata = { title: "Check a certificate · DaveUp", robots: { index: false } };

/** Public: anyone with a certificate's link or code can check it. */
export default async function CheckPage({ params }: { params: Promise<{ code?: string[] }> }) {
  const { code } = await params;
  return (
    <main className="app-ambient min-h-dvh px-4 py-8">
      <CheckCertificate initial={code?.[0] ?? ""} />
    </main>
  );
}
