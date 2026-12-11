// language: TS, file: apps/admin/src/lib/utils.ts, target: Next.js admin (shadcn/ui pattern)
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Combina classes utilitárias resolvendo conflitos do Tailwind (padrão shadcn/ui). */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
