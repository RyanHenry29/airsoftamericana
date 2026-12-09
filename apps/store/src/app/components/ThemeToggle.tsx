// language: TSX, file: apps/store/src/app/components/ThemeToggle.tsx, target: Next.js App Router
// Alternância de tema claro/escuro da loja. O tema salvo volta no script
// pré-pintura do layout (sem flash); aqui só lemos e gravamos a preferência.
"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

export function ThemeToggle({ withLabel = false }: { withLabel?: boolean }) {
  const [light, setLight] = useState(false);

  useEffect(() => {
    setLight(document.documentElement.dataset.theme === "light");
  }, []);

  function toggle() {
    const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    setLight(next === "light");
    try {
      localStorage.setItem("aa-theme", next);
    } catch {
      // sem armazenamento: o tema vale só nesta sessão
    }
  }

  return (
    <button
      type="button"
      className="header-action"
      onClick={toggle}
      aria-label={light ? "Mudar para o tema escuro" : "Mudar para o tema claro"}
      title={light ? "Tema escuro" : "Tema claro"}
    >
      {light ? <Moon size={20} aria-hidden="true" /> : <Sun size={20} aria-hidden="true" />}
      {withLabel ? (
        <span className="header-action__label">{light ? "Tema escuro" : "Tema claro"}</span>
      ) : null}
    </button>
  );
}
