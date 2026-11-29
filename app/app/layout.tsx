import type { Metadata, Viewport } from "next";
import { Fraunces, IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import type { ReactNode } from "react";
import { AppChrome } from "@/components/sandbox/AppChrome";
import { SandboxProvider } from "@/components/sandbox/SandboxProvider";
import { InkDefs } from "@/components/ui/InkDefs";
import { LanguageProvider } from "@/components/LanguageProvider";
import "./globals.css";

// DESIGN §4: Fraunces (variable, opsz + SOFT axes), IBM Plex Sans, IBM Plex Mono.
const fraunces = Fraunces({
  subsets: ["latin"],
  style: ["normal", "italic"],
  axes: ["opsz", "SOFT"],
  variable: "--font-fraunces",
  display: "swap",
  adjustFontFallback: true,
  preload: true,
});

const plexSans = IBM_Plex_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-sans",
  display: "swap",
  adjustFontFallback: true,
  preload: true,
});

const plexMono = IBM_Plex_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-plex-mono",
  display: "swap",
  adjustFontFallback: true,
  preload: true,
});

export const viewport: Viewport = { themeColor: "#dcd6c8" };

export const metadata: Metadata = {
  // Absolute base for the Open Graph and Twitter image URLs (app/opengraph-image.png, app/twitter-image.png).
  metadataBase: new URL("https://unknot-umut-28c4.vercel.app"),
  title: "Unknot",
  description: "Untie supply-chain debt. Verifiable on Solana.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${fraunces.variable} ${plexSans.variable} ${plexMono.variable}`}>
      <body className="font-sans text-body text-ink">
        <InkDefs />
        <LanguageProvider>
          <SandboxProvider>
            <AppChrome>{children}</AppChrome>
          </SandboxProvider>
        </LanguageProvider>
      </body>
    </html>
  );
}
