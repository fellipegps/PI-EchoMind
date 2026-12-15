import { cn } from "@/lib/utils";

/** Três barras arredondadas e escalonadas usadas para abrir e recolher os menus do EchoMind. */
export function EchoMindMenuIcon({ className }: { className?: string }) {
  return (
    <svg className={cn("size-6", className)} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="5.5" strokeLinecap="round" aria-hidden="true">
      <path d="M14.8 4.5h5.6M3.6 12h16.8M3.6 19.5h5.6" />
    </svg>
  );
}
