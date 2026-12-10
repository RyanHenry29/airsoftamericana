// language: TSX, file: apps/admin/src/app/(panel)/gateways/layout.tsx, target: Next.js 16 admin
import type { ReactNode } from "react";
import { Barlow, Barlow_Condensed } from "next/font/google";

const body = Barlow({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
  variable: "--gateway-font-body",
});

const display = Barlow_Condensed({
  subsets: ["latin"],
  weight: ["600", "700", "800"],
  display: "swap",
  variable: "--gateway-font-display",
});

export default function GatewaysLayout({ children }: { children: ReactNode }) {
  return (
    <div className={`${body.variable} ${display.variable}`} style={{ display: "contents" }}>
      {children}
    </div>
  );
}
