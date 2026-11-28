// Hands a file the browser built to the person: a Blob behind a temporary link. Nothing leaves the page.

export function downloadFile(name: string, bytes: Uint8Array, type: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // The download has been handed to the browser by the time the click returns; release the URL a moment later.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A file-name part: letters and digits, everything else becomes "-". */
export function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "member";
}
