// language: TSX, file: apps/store/src/app/components/WhatsAppFloat.tsx, target: Next.js App Router
// Botão flutuante de WhatsApp da loja — só renderiza com número configurado
// (settings do banco, mesma fonte do rodapé). Fica acima da faixa de cookies
// enquanto ela está visível e desce para o canto quando o cliente escolhe.
"use client";

import { MessageCircle } from "lucide-react";

export function WhatsAppFloat({ number }: { number: string }) {
  const digits = number.replace(/\D/g, "");
  if (!digits) return null;
  return (
    <a
      className="wa-float"
      href={`https://wa.me/${digits}`}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Falar com a loja no WhatsApp"
    >
      <MessageCircle size={24} strokeWidth={2} aria-hidden="true" />
    </a>
  );
}
