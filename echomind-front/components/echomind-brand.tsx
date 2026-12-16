import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/** Símbolo do EchoMind (o mesmo do favicon) desenhado com a cor do texto, para funcionar nos dois temas. */
export function EchoMindSymbol({ className, ...props }: ComponentProps<"svg">) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" focusable="false" className={cn("size-6", className)} {...props}>
      <g fill="currentColor">
        <path d="M32 18Q32 32 46 32Q32 32 32 46Q32 32 18 32Q32 32 32 18Z" />
        {[0, 180].map((angle) => (
          <g key={angle} transform={angle ? `rotate(${angle} 32 32)` : undefined}>
            <path d="M32 32V4M32 25C32 16 23 20 21 11M32 25C32 16 41 20 43 11" fill="none" stroke="currentColor" strokeWidth="3.2" />
            <circle cx="32" cy="4" r="3.6" />
            <circle cx="21" cy="11" r="2.9" />
            <circle cx="43" cy="11" r="2.9" />
            <path d="M32 32H7M39 32C50 32 46 23 55 19M39 32C50 32 46 41 55 45" fill="none" stroke="currentColor" strokeWidth="3.2" />
            <circle cx="7" cy="32" r="3" />
            <circle cx="55" cy="19" r="3.4" />
            <circle cx="55" cy="45" r="3.4" />
          </g>
        ))}
      </g>
    </svg>
  );
}

export function EchoMindBrand({ className, ...props }: ComponentProps<"span">) {
  return (
    <span data-slot="echomind-brand" className={cn("inline-flex items-center gap-3 font-semibold tracking-tight text-foreground", className)} {...props}>
      <EchoMindSymbol className="size-8 shrink-0" />
      <span>EchoMind</span>
    </span>
  );
}

export function AssistantAvatar({ className, ...props }: ComponentProps<"span">) {
  return (
    <span data-slot="assistant-avatar" role="img" aria-label="Assistente EchoMind" className={cn("inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-primary", className)} {...props}>
      <EchoMindSymbol className="size-5" />
    </span>
  );
}
