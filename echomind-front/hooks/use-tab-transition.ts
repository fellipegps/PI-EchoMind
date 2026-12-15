"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type TabTransitionPhase = "idle" | "exiting";

const EXIT_DURATION_MS = 100;
const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

export function useTabTransition(initialValue: string) {
  const [value, setValue] = useState(initialValue);
  const [visited, setVisited] = useState<string[]>([initialValue]);
  const [phase, setPhase] = useState<TabTransitionPhase>("idle");
  const currentValueRef = useRef(initialValue);
  const pendingValueRef = useRef<string | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generationRef = useRef(0);
  const mountedRef = useRef(true);
  const reducedMotionRef = useRef(false);

  const clearTransitionTimer = useCallback(() => {
    generationRef.current += 1;
    if (timeoutRef.current !== null) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }, []);

  const commitValue = useCallback(
    (nextValue: string) => {
      clearTransitionTimer();
      pendingValueRef.current = null;
      currentValueRef.current = nextValue;

      if (mountedRef.current) {
        setValue(nextValue);
        setPhase("idle");
      }
    },
    [clearTransitionTimer],
  );

  const onValueChange = useCallback(
    (nextValue: string) => {
      if (!mountedRef.current) return;

      // Mount a destination before showing it, and retain it after a cancellation.
      setVisited((previous) =>
        previous.includes(nextValue) ? previous : [...previous, nextValue],
      );

      if (
        nextValue === currentValueRef.current ||
        reducedMotionRef.current
      ) {
        commitValue(nextValue);
        return;
      }

      if (nextValue === pendingValueRef.current) return;

      clearTransitionTimer();
      pendingValueRef.current = nextValue;
      setPhase("exiting");
      const generation = generationRef.current;

      timeoutRef.current = setTimeout(() => {
        if (
          mountedRef.current &&
          generation === generationRef.current &&
          pendingValueRef.current === nextValue
        ) {
          commitValue(nextValue);
        }
      }, EXIT_DURATION_MS);
    },
    [clearTransitionTimer, commitValue],
  );

  useEffect(() => {
    mountedRef.current = true;

    const mediaQuery =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia(REDUCED_MOTION_QUERY)
        : null;

    const syncMotionPreference = () => {
      reducedMotionRef.current = mediaQuery?.matches ?? false;

      if (reducedMotionRef.current && pendingValueRef.current !== null) {
        commitValue(pendingValueRef.current);
      }
    };

    syncMotionPreference();

    if (typeof mediaQuery?.addEventListener === "function") {
      mediaQuery.addEventListener("change", syncMotionPreference);
    } else {
      mediaQuery?.addListener?.(syncMotionPreference);
    }

    return () => {
      mountedRef.current = false;
      clearTransitionTimer();
      pendingValueRef.current = null;

      if (typeof mediaQuery?.removeEventListener === "function") {
        mediaQuery.removeEventListener("change", syncMotionPreference);
      } else {
        mediaQuery?.removeListener?.(syncMotionPreference);
      }
    };
  }, [clearTransitionTimer, commitValue]);

  return { value, onValueChange, visited, phase };
}
