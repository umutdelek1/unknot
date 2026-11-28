"use client";

import { useLanguage } from "@/components/LanguageProvider";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { RoundState } from "@unknot/client";
import { Masthead, RpcNotice } from "@/components/ui";
import { explorerAddressUrl } from "@/lib/explorer";
import { cx } from "@/lib/cx";
import { formatSol } from "@/lib/format";
import { useSandbox } from "./SandboxProvider";
import { StartOver } from "./StartOver";

const SCREENS = [
  { href: "/", label: "Cluster" },
  { href: "/round", label: "Round" },
  { href: "/audit", label: "Audit" },
] as const;

export function AppChrome({ children }: { children: ReactNode }) {
  const { language, t } = useLanguage();
  const sb = useSandbox();
  const pathname = usePathname();
  const router = useRouter();
  const [returning, setReturning] = useState(false);
  useEffect(() => {
    if (pathname === "/") setReturning(false);
  }, [pathname]);

  function startOver() {
    if (!sb.startOver()) return;
    if (pathname !== "/") {
      setReturning(true);
      router.replace("/");
    }
  }
  const round = sb.view?.round?.data;
  // From the cluster and round screens, "Audit" opens the audit of the round on screen.
  const auditHref = sb.view?.round ? `/audit?round=${sb.view.round.address}` : "/audit";
  // The development styleguide draws its own page furniture.
  if (pathname.startsWith("/styleguide")) return <>{children}</>;

  return (
    <>
      <Masthead
        clusterName={sb.cluster ? t("Demo cluster") : null}
        clusterAddress={sb.cluster}
        network={sb.config?.network ?? "devnet"}
        chainTime={sb.view?.chainTime ?? null}
        // The knot opens again every time a round has settled (after the closing animation of the rope graph).
        untieKey={!sb.closing && round && round.state === RoundState.Settled ? Number(round.id) : 0}
        verifiedHref={sb.cluster ? explorerAddressUrl(sb.cluster) : undefined}
        demoAction={sb.cluster && (
          <StartOver
            key={sb.cluster}
            cluster={sb.cluster}
            roundOpen={(sb.view?.cluster.data.activeRound ?? 0n) !== 0n}
            checkingRound={!sb.view && !sb.slow && !sb.missing}
            busy={sb.hasActions}
            onConfirm={startOver}
          />
        )}
      />
      <nav aria-label={t("Screens")} className="mx-auto max-w-page px-6 pt-4">
        <ul className="flex gap-6">
          {SCREENS.map(({ href, label }) => {
            const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
            return (
              <li key={href}>
                <Link
                  href={href === "/audit" ? auditHref : href}
                  data-testid={`nav-${label.toLowerCase()}`}
                  aria-current={active ? "page" : undefined}
                  className={cx(
                    "text-label font-semibold uppercase tracking-[0.08em]",
                    active ? "border-b-2 border-ink pb-1 text-ink" : "pb-1 text-ink-muted hover:text-ink",
                  )}
                >
                  {t(label)}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {sb.slow && <RpcNotice retryInSeconds={3} />}
      {sb.configError && (
        <div role="status" data-testid="config-notice" className="bg-paper-sunk">
          <p className="mx-auto max-w-page px-6 py-2 text-small text-ink">
            {language === "en"
              ? t("The server is not ready yet ({0}). Reading again every few seconds; nothing is lost.", sb.configError)
              : t("The server is not ready yet. Reading again every few seconds; nothing is lost.")}
          </p>
        </div>
      )}
      {sb.config?.relayerLow && (
        <div role="status" data-testid="relayer-low" className="bg-paper-sunk">
          <p className="mx-auto max-w-page px-6 py-2 text-small text-ink">
            {sb.config.relayerLamports === null
              ? t("The demo relayer is low on devnet SOL, so no new transaction can be sent. The screens stay readable and nothing is lost; sending resumes once it is refilled.")
              : t("The demo relayer is low on devnet SOL ({0} left), so no new transaction can be sent. The screens stay readable and nothing is lost; sending resumes once it is refilled.", formatSol(sb.config.relayerLamports))}
          </p>
        </div>
      )}
      {(!returning || pathname === "/") && <Fragment key={sb.demoRevision}>{children}</Fragment>}
    </>
  );
}
