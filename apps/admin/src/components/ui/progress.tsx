"use client";

// language: TSX, file: apps/admin/src/components/ui/progress.tsx, target: Next.js admin
// Progress copiado do registry oficial shadcn-ui/ui (new-york-v4): Radix
// Progress com indicador em translateX, trilha bg-primary/20.
import * as React from "react";
import { cn } from "../../lib/utils";
import { Progress as ProgressPrimitive } from "radix-ui";

function Progress({
  className,
  value,
  ...props
}: React.ComponentProps<typeof ProgressPrimitive.Root>) {
  return (
    <ProgressPrimitive.Root
      data-slot="progress"
      className={cn(
        "relative h-2 w-full overflow-hidden rounded-full bg-primary/20",
        className,
      )}
      {...props}
    >
      <ProgressPrimitive.Indicator
        data-slot="progress-indicator"
        className="h-full w-full flex-1 bg-primary transition-all"
        style={{ transform: `translateX(-${100 - (value || 0)}%)` }}
      />
    </ProgressPrimitive.Root>
  );
}

export { Progress };
