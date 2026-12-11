// language: TSX, file: apps/admin/src/components/ui/badge.tsx, target: Next.js admin (shadcn/ui pattern)
// Badge no padrão shadcn/ui (CVA), com variantes semânticas do painel
// (success/warning/destructive) e tamanho sm para tabelas densas.
// Cores via tokens (--success/--warning/--destructive) — adaptam ao tema claro.
import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 border border-transparent font-bold uppercase tracking-wider",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground",
        secondary: "bg-muted text-muted-foreground",
        success: "bg-success/15 text-success border-success/30",
        warning: "bg-warning/15 text-warning border-warning/30",
        destructive: "bg-destructive/15 text-destructive border-destructive/30",
        outline: "border-border text-foreground",
      },
      size: {
        default: "px-2.5 py-1 text-xs rounded-[2px]",
        sm: "px-2 py-0.5 text-[0.6875rem] tracking-wide rounded-[2px] whitespace-nowrap",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, size, ...props }: BadgeProps) {
  return (
    <span
      data-slot="badge"
      className={cn(badgeVariants({ variant, size }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
