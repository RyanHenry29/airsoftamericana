// language: TSX, file: apps/store/src/app/components/WebVitals.tsx, target: Next.js App Router
"use client";

import { useReportWebVitals } from "next/web-vitals";
import { trackEvent } from "../lib/analytics";

/** Core Web Vitals para o dataLayer — só sai com consentimento (SEO-06/UX-02). */
export function WebVitals() {
  useReportWebVitals((metric) => {
    trackEvent("web_vital", {
      name: metric.name,
      value: Math.round(metric.value),
      id: metric.id,
    });
  });
  return null;
}
