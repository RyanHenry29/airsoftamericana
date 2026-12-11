// language: TSX, file: apps/store/src/app/conta/OrderProgress.tsx, target: Next.js App Router
// Linha do tempo do pedido: o cliente vê de relance em que ponto a compra
// está — na lista de Meus pedidos (compacto), no detalhe do pedido e no
// rastreamento público. Status terminais viram aviso, não etapa.
import {
  AlertTriangle,
  BadgeCheck,
  CheckCircle2,
  ClipboardList,
  Package,
  PackageCheck,
  Truck,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { STATUS_LABEL } from "./order-labels";

type Step = { label: string; icon: LucideIcon };

const STEPS: Step[] = [
  { label: "Recebido", icon: ClipboardList },
  { label: "Pagamento", icon: BadgeCheck },
  { label: "Separação", icon: Package },
  { label: "Preparando", icon: PackageCheck },
  { label: "Enviado", icon: Truck },
  { label: "Entregue", icon: CheckCircle2 },
];

const TERMINAL_BAD = new Set(["cancelado", "reembolsado", "em_disputa", "chargeback_recebido"]);

const TERMINAL_TEXT: Record<string, string> = {
  cancelado: "Este pedido foi cancelado e não seguirá para envio.",
  reembolsado: "O valor foi devolvido ao método de pagamento.",
  em_disputa: "Estamos cuidando disso e retornaremos pelo seu e-mail e na sua conta.",
  chargeback_recebido: "Estamos cuidando disso e retornaremos pelo seu e-mail e na sua conta.",
};

/** Índice da etapa atual (0–5). Status desconhecido cai no recebimento. */
export function stepIndexForStatus(status: string): number {
  switch (status) {
    case "pagamento_aprovado":
      return 1;
    case "separacao":
      return 2;
    case "preparando_envio":
      return 3;
    case "enviado":
      return 4;
    case "entregue":
      return 5;
    default:
      return 0;
  }
}

export function OrderProgress({
  status,
  variant = "full",
}: {
  status: string;
  variant?: "full" | "compact";
}) {
  const label = STATUS_LABEL[status] ?? status;

  if (TERMINAL_BAD.has(status)) {
    const bad = status === "cancelado" || status === "reembolsado";
    return (
      <div className="order-progress-terminal" role="status">
        {bad ? (
          <XCircle size={16} strokeWidth={2} aria-hidden="true" />
        ) : (
          <AlertTriangle size={16} strokeWidth={2} aria-hidden="true" />
        )}
        <span>
          <strong>{label}</strong>
          {TERMINAL_TEXT[status] ? <span className="order-progress-terminal__sub"> — {TERMINAL_TEXT[status]}</span> : null}
        </span>
      </div>
    );
  }

  const current = stepIndexForStatus(status);

  if (variant === "compact") {
    return (
      <div className="order-progress-compact" aria-label={`Andamento: ${label}`}>
        <div className="order-progress-compact__bar" aria-hidden="true">
          {STEPS.map((s, i) => (
            <span key={s.label} className={i <= current ? "is-on" : undefined} />
          ))}
        </div>
        <span className="order-progress-compact__label">{STEPS[current]?.label}</span>
      </div>
    );
  }

  return (
    <ol className="order-progress" aria-label={`Andamento do pedido: ${label}`}>
      {STEPS.map((step, i) => {
        const Icon = step.icon;
        const state = i < current || status === "entregue" ? "done" : i === current ? "current" : "todo";
        return (
          <li
            key={step.label}
            className={`order-progress__step is-${state}`}
            aria-current={state === "current" ? "step" : undefined}
          >
            <span className="order-progress__dot">
              <Icon size={15} strokeWidth={2} aria-hidden="true" />
              {state === "done" ? <span className="sr-only">concluído</span> : null}
            </span>
            <span className="order-progress__label">{step.label}</span>
          </li>
        );
      })}
    </ol>
  );
}
