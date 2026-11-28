import { Suspense } from "react";
import { AuditScreen } from "@/components/audit/AuditScreen";
import { LoadingLedger } from "@/components/ui";

export const metadata = { title: "Audit — Unknot" };

export default function AuditPage() {
  // The round comes from the query string (?round= or ?cluster=&n=), read on the client.
  return (
    <Suspense fallback={<main className="mx-auto max-w-audit px-6 pt-10"><LoadingLedger rows={9} /></main>}>
      <AuditScreen />
    </Suspense>
  );
}
