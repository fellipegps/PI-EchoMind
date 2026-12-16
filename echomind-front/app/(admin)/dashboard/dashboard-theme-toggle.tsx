"use client";

import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import styles from "./dashboard-theme-toggle.module.css";

export function DashboardThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const dark = resolvedTheme === "dark";
  const Icon = dark ? Moon : Sun;

  return (
    <button
      type="button"
      className={`${styles.toggle} inline-grid size-11 place-items-center rounded-sm border border-input shadow-xs`}
      aria-label={dark ? "Ativar tema claro" : "Ativar tema escuro"}
      onClick={() => setTheme(dark ? "light" : "dark")}
    >
      <Icon aria-hidden="true" className="size-4" />
    </button>
  );
}
