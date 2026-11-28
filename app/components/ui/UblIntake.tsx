"use client";

import { useLanguage } from "@/components/LanguageProvider";
import { localizeText } from "@/lib/i18n";

import { parseUbl, toHex, UblError, type ParsedUbl } from "@unknot/ubl";
import { useState } from "react";
import { InvoiceSlip } from "./InvoiceSlip";
import { UblDropzone } from "./UblDropzone";
import { Button } from "./Button";

// DESIGN §7.13: the dropzone, and once a file is dropped, a slip whose fields are written in one by one.
// Parsing is done by @unknot/ubl, which is the same code the program tests use.

type Intake =
  | { phase: "idle" }
  | { phase: "slip"; parsed: ParsedUbl; fileName: string; key: number }
  | { phase: "error"; message: string };

const DAY_MS = 86_400_000;

export function UblIntake({ onParsed }: { onParsed?: (parsed: ParsedUbl, file: File) => void }) {
  const { language, t } = useLanguage();
  const [state, setState] = useState<Intake>({ phase: "idle" });
  const [count, setCount] = useState(0);

  async function take(file: File) {
    try {
      const parsed = parseUbl(new Uint8Array(await file.arrayBuffer()));
      setCount((n) => n + 1);
      setState({ phase: "slip", parsed, fileName: file.name, key: count + 1 });
      onParsed?.(parsed, file);
    } catch (err) {
      const message = err instanceof UblError ? err.message : "This file could not be read as a Peppol BIS 3 UBL invoice.";
      setState({ phase: "error", message });
    }
  }

  if (state.phase === "slip") {
    const { parsed } = state;
    const dueMs = parsed.kind === "invoice" ? Number(parsed.dueTs) * 1000 : null;
    const daysOverdue = dueMs === null ? null : Math.floor((Date.now() - dueMs) / DAY_MS);
    return (
      <div className="flex max-w-sm flex-col items-start gap-4">
        <InvoiceSlip
          key={state.key}
          className="w-full"
          writeIn
          status="created"
          invoiceNo={parsed.invoiceNo}
          seller={parsed.sellerVat}
          debtor={parsed.buyerVat}
          amount={parsed.amount}
          dueDate={parsed.kind === "invoice" ? parsed.dueDate : null}
          daysOverdue={daysOverdue}
          ublHash={toHex(parsed.ublHash)}
        />
        <Button variant="secondary" onClick={() => setState({ phase: "idle" })}>
          {t("Drop another file")}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <UblDropzone onFile={take} />
      {state.phase === "error" && (
        <p role="alert" className="bg-paper-sunk px-3 py-2 font-mono text-mono-small text-ink">
          {localizeText(language, t, state.message, "This file could not be read as a Peppol BIS 3 UBL invoice.")}
        </p>
      )}
    </div>
  );
}
