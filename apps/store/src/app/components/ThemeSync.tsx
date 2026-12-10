// language: TSX, file: apps/store/src/app/components/ThemeSync.tsx, target: Next.js App Router
// O tema mora em <html data-theme>, aplicado antes da pintura pelo script do
// layout. A hidratação do React pode reconciliar o elemento <html> e derrubar
// esse atributo; este componente o restaura a cada montagem e a cada rota,
// lendo a mesma preferência salva. Sem efeito visual: só devolve o atributo.
"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

export function ThemeSync() {
  const pathname = usePathname();

  useEffect(() => {
    try {
      const saved = localStorage.getItem("aa-theme");
      if (saved !== "light" && saved !== "dark") return;
      if (document.documentElement.dataset.theme !== saved) {
        document.documentElement.dataset.theme = saved;
      }
    } catch {
      // sem armazenamento: mantém o tema padrão da casa
    }
  }, [pathname]);

  return null;
}
