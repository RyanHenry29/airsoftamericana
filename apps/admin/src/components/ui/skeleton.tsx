// language: TSX, file: apps/admin/src/components/ui/skeleton.tsx, target: Next.js admin (shadcn/ui pattern)
// Skeleton no padrão shadcn/ui: pulso suave sobre o token --muted, sem brilho.
// motion-reduce desliga a animação (respeita prefers-reduced-motion).
import * as React from "react";
import { cn } from "../../lib/utils";

function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="skeleton"
      aria-hidden="true"
      className={cn("animate-pulse rounded-none bg-muted motion-reduce:animate-none", className)}
      {...props}
    />
  );
}

export { Skeleton };
