"use client";

import Link from "next/link";
import { Check } from "lucide-react";

type StepId = "cart" | "checkout" | "payment";

const STEPS: { id: StepId; label: string; href?: string }[] = [
  { id: "cart", label: "Carrinho", href: "/cart" },
  { id: "checkout", label: "Entrega e pagamento", href: "/checkout" },
  { id: "payment", label: "Confirmação" },
];

export function CheckoutStepper({ current }: { current: StepId }) {
  const currentIndex = STEPS.findIndex((s) => s.id === current);
  return (
    <nav aria-label="Etapas da compra" className="checkout-stepper">
      <ol className="checkout-stepper__list">
        {STEPS.map((step, index) => {
          const state = index < currentIndex ? "done" : index === currentIndex ? "current" : "next";
          const inner = (
            <>
              <span className="checkout-stepper__num" aria-hidden="true">
                {state === "done" ? <Check size={14} strokeWidth={2.5} /> : index + 1}
              </span>
              <span className="checkout-stepper__label">{step.label}</span>
              {state === "done" ? <span className="sr-only">(concluída)</span> : null}
            </>
          );
          return (
            <li key={step.id} className={`checkout-stepper__item is-${state}`} aria-current={state === "current" ? "step" : undefined}>
              {step.href && state === "done" ? (
                <Link href={step.href} className="checkout-stepper__link max-sm:min-h-[44px] max-sm:items-start! max-sm:gap-2! max-sm:pr-1!">{inner}</Link>
              ) : (
                <span className="checkout-stepper__link">{inner}</span>
              )}
              {index < STEPS.length - 1 ? <span className="checkout-stepper__line max-sm:mr-1! max-sm:min-w-2!" aria-hidden="true" /> : null}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
