"use client";

import { useLayoutEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import styles from "./tab-motion.module.css";

export function SlidingTabsList({
  value,
  indicator = "line",
  className,
  children,
  ...props
}: ComponentProps<typeof TabsList> & { value: string; indicator?: "line" | "pill" }) {
  const listRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const list = listRef.current;
    const active = list?.querySelector<HTMLElement>('[role="tab"][data-state="active"]');
    if (!list || !active) return;

    const align = () => {
      const target = active.getBoundingClientRect();
      const origin = list.getBoundingClientRect();
      if (!target.width) return;
      list.style.setProperty("--tab-indicator-x", `${target.left - origin.left}px`);
      list.style.setProperty("--tab-indicator-y", `${target.top - origin.top}px`);
      list.style.setProperty("--tab-indicator-width", `${target.width}px`);
      list.style.setProperty("--tab-indicator-height", `${target.height}px`);
      list.dataset.motionReady = "true";
    };

    align();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(align);
    observer?.observe(list);
    observer?.observe(active);
    window.addEventListener("resize", align);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", align);
    };
  }, [value]);

  return (
    <TabsList ref={listRef} className={cn(styles.list, className)} data-indicator={indicator} {...props}>
      <span aria-hidden="true" className={styles.indicator} />
      {children}
    </TabsList>
  );
}

// Radix skips reselecting the controlled value. Notify the transition too so
// returning to the visible tab can cancel a destination that is still pending.
export function MotionTabsTrigger({
  onSelect,
  value,
  disabled,
  ...props
}: Omit<ComponentProps<typeof TabsTrigger>, "onSelect" | "onMouseDown" | "onFocus" | "onKeyDown"> & {
  onSelect: (value: string) => void;
}) {
  return (
    <TabsTrigger
      {...props}
      value={value}
      disabled={disabled}
      onMouseDown={(event) => {
        if (!disabled && event.button === 0 && !event.ctrlKey) onSelect(value);
      }}
      onFocus={() => { if (!disabled) onSelect(value); }}
      onKeyDown={(event) => {
        if (!disabled && (event.key === "Enter" || event.key === " ")) onSelect(value);
      }}
    />
  );
}

export function TabContentTransition({ phase, children }: { phase: "idle" | "exiting"; children: ReactNode }) {
  return <div className={styles.stage} data-phase={phase} inert={phase === "exiting"}>{children}</div>;
}
