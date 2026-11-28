"use client";

import { useRef, useState } from "react";
import { useT } from "@/components/LanguageProvider";
import { Button } from "@/components/ui";
import { explorerAddressUrl } from "@/lib/explorer";

interface StartOverProps {
  cluster: string;
  roundOpen: boolean;
  checkingRound: boolean;
  busy: boolean;
  onConfirm: () => void;
}

export function StartOver({ cluster, roundOpen, checkingRound, busy, onConfirm }: StartOverProps) {
  const t = useT();
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [copy, setCopy] = useState<"copied" | "failed" | null>(null);

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(cluster);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }

  return (
    <>
      <Button
        variant="secondary"
        disabled={busy}
        aria-haspopup="dialog"
        className="w-full px-2"
        onClick={() => {
          setCopy(null);
          dialog.current?.showModal();
          cancel.current?.focus();
        }}
      >
        {t("Start over")}
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby="start-over-title"
        aria-describedby={roundOpen ? "start-over-description start-over-open-round" : "start-over-description"}
        className="start-over-dialog fixed inset-0 m-auto w-[min(30rem,calc(100vw-2rem))] rounded-sheet border border-rule paper-grain p-8 text-ink shadow-dialog"
      >
        <h2 id="start-over-title" className="font-serif text-h2">{t("Start a new demo?")}</h2>
        <p id="start-over-description" className="mt-3 text-body text-ink-muted">
          {t("This browser forgets the demo keys and returns to the start. The current cluster stays on devnet and can still be audited.")}
        </p>
        {checkingRound && <p role="status" className="mt-3">{t("Reading the chain.")}</p>}
        {roundOpen && (
          <p id="start-over-open-round" role="status" className="mt-3 font-semibold">
            {t("A round is still open; its test tokens stay in the vault.")}
          </p>
        )}
        <div className="my-5 border-y border-rule-strong py-4">
          <code className="block break-all font-mono text-mono-small">{cluster}</code>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-small">
            <button type="button" className="underline underline-offset-2" onClick={() => void copyAddress()}>
              {t("Copy address")}
            </button>
            <a className="underline underline-offset-2" href={explorerAddressUrl(cluster)} target="_blank" rel="noopener noreferrer">
              Explorer
            </a>
            <span role="status">
              {copy === "copied" ? t("Address copied.") : copy === "failed" ? t("Could not copy the address.") : null}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap justify-end gap-3">
          <Button ref={cancel} variant="secondary" onClick={() => dialog.current?.close()}>{t("Cancel")}</Button>
          <Button variant="secondary" disabled={busy || checkingRound} onClick={onConfirm}>{t("Start over")}</Button>
        </div>
      </dialog>
    </>
  );
}
