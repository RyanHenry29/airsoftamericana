// language: TSX, file: apps/store/src/app/components/CustomerAvatar.tsx, target: Next.js App Router
// Foto de perfil de qualquer cliente (avaliações/perfil público): se não há
// foto, mostra as iniciais — nunca quebra o layout.
"use client";

import { useEffect, useState } from "react";

export function CustomerAvatar({
  customerId,
  name,
  size = 28,
}: {
  customerId: string;
  name: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  // Caminho relativo montado só no cliente: o SSR usaria a API absoluta
  // (localhost:4000 em dev) e a hidratação não troca o src — a foto quebrava.
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    setSrc(`/api/store/customers/${customerId}/avatar`);
  }, [customerId]);
  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");

  if (failed || !src) {
    return (
      <span
        aria-hidden="true"
        style={{
          width: size,
          height: size,
          display: "inline-grid",
          placeItems: "center",
          borderRadius: 2,
          background: "var(--primary)",
          color: "#000",
          fontFamily: "var(--font-mono, monospace)",
          fontSize: Math.max(10, Math.round(size * 0.38)),
          fontWeight: 700,
          flex: "none",
        }}
      >
        {initials || "C"}
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- avatar é servido pela API (bytes), fora do otimizador
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      onError={() => setFailed(true)}
      style={{
        width: size,
        height: size,
        objectFit: "cover",
        borderRadius: 2,
        flex: "none",
        background: "var(--panel, #121514)",
      }}
    />
  );
}
