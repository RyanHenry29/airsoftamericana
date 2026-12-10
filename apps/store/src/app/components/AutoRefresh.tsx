// language: TSX, file: apps/store/src/app/components/AutoRefresh.tsx, target: Next.js App Router
"use client";

/**
 * Quem volta para a aba da home vê o dado atual: ao focar a janela ou
 * quando a aba fica visível de novo, a página re-renderiza do servidor
 * (com o cache já purgado pela API a cada save no painel). Montado SÓ na
 * home — nunca em carrinho/checkout/conta, onde um refresh no meio da
 * digitação seria perda de tempo do cliente. Teto de 1 refresh a cada
 * 30s para não martelar o servidor em troca rápida de abas.
 */
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

export function AutoRefresh() {
  const router = useRouter();
  const last = useRef(0);

  useEffect(() => {
    const refresh = () => {
      const now = Date.now();
      if (now - last.current < 30_000) return;
      last.current = now;
      router.refresh();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", refresh);
    };
  }, [router]);

  return null;
}
