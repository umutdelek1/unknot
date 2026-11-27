import type { ReactNode } from "react";

export const metadata = {
  title: "Unknot",
  description: "Untie supply-chain debt. Verifiable on Solana.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
