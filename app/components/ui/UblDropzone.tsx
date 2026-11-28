"use client";

import { useT } from "@/components/LanguageProvider";

import { useId, useRef, useState, type DragEvent } from "react";
import { cx } from "@/lib/cx";

// DESIGN §7.13. A large dashed rectangle (rule-strong, 6/4). The prompt sits top-left, not centred.
// Keyboard: the whole area is a label for a real file input; Enter / Space opens the picker.

export interface UblDropzoneProps {
  onFile: (file: File) => void;
  disabled?: boolean;
  className?: string;
}

export function UblDropzone({ onFile, disabled, className }: UblDropzoneProps) {
  const t = useT();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const take = (files: FileList | null | undefined) => {
    const file = files?.[0];
    if (file) onFile(file);
  };

  const onDrop = (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setOver(false);
    if (!disabled) take(e.dataTransfer.files);
  };

  return (
    <label
      htmlFor={inputId}
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={cx(
        "relative block min-h-56 cursor-pointer rounded-input p-6 text-ink focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink",
        over ? "bg-paper-sunk" : "bg-transparent",
        disabled && "cursor-not-allowed text-ink-faint",
        className,
      )}
    >
      <svg aria-hidden="true" className="pointer-events-none absolute inset-0 size-full text-rule-strong" fill="none">
        <rect
          x="0.5"
          y="0.5"
          rx="2"
          fill="none"
          stroke="currentColor"
          strokeWidth="1"
          strokeDasharray="6 4"
          style={{ width: "calc(100% - 1px)", height: "calc(100% - 1px)" }}
        />
      </svg>
      <input
        id={inputId}
        ref={inputRef}
        type="file"
        accept=".xml,application/xml,text/xml"
        disabled={disabled}
        className="sr-only"
        onChange={(e) => {
          take(e.target.files);
          e.target.value = "";
        }}
      />
      <span className="relative block">
        <span className="block text-h3 font-semibold">{t("Drop a Peppol UBL invoice")}</span>
        <span className="mt-1 block text-small text-ink-muted">{t("XML, Peppol BIS 3 · amounts in EUR")}</span>
      </span>
    </label>
  );
}
