import { StrictMode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useTabTransition } from "./use-tab-transition";

const originalMatchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");

function mockMotionPreference(initialMatches = false, legacy = false) {
  const listeners = new Set<() => void>();
  let matches = initialMatches;
  const addListener = vi.fn((listener: () => void) => listeners.add(listener));
  const removeListener = vi.fn((listener: () => void) => listeners.delete(listener));
  const addEventListener = vi.fn((_type: string, listener: () => void) => {
    listeners.add(listener);
  });
  const removeEventListener = vi.fn((_type: string, listener: () => void) => {
    listeners.delete(listener);
  });
  const mediaQuery = {
    get matches() {
      return matches;
    },
    media: "(prefers-reduced-motion: reduce)",
    onchange: null,
    addListener,
    removeListener,
    ...(legacy ? {} : { addEventListener, removeEventListener }),
    dispatchEvent: vi.fn(),
  };

  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: vi.fn(() => mediaQuery),
  });

  return {
    listeners,
    removeListener,
    removeEventListener,
    change(nextMatches: boolean) {
      matches = nextMatches;
      listeners.forEach((listener) => listener());
    },
  };
}

describe("useTabTransition", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockMotionPreference();
  });

  afterEach(() => {
    cleanup();
    vi.clearAllTimers();
    vi.useRealTimers();

    if (originalMatchMedia) {
      Object.defineProperty(window, "matchMedia", originalMatchMedia);
    } else {
      Reflect.deleteProperty(window, "matchMedia");
    }
  });

  it("retains the current value during exit while eagerly visiting the destination", () => {
    const { result } = renderHook(() => useTabTransition("insights"));

    expect(result.current).toMatchObject({
      value: "insights",
      visited: ["insights"],
      phase: "idle",
    });

    act(() => result.current.onValueChange("health"));

    expect(result.current).toMatchObject({
      value: "insights",
      visited: ["insights", "health"],
      phase: "exiting",
    });

    act(() => vi.advanceTimersByTime(99));
    expect(result.current.value).toBe("insights");
    expect(result.current.phase).toBe("exiting");

    act(() => vi.advanceTimersByTime(1));
    expect(result.current.value).toBe("health");
    expect(result.current.phase).toBe("idle");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ignores the current option and does not restart a repeated pending destination", () => {
    const { result } = renderHook(() => useTabTransition("insights"));

    act(() => result.current.onValueChange("insights"));
    expect(result.current.phase).toBe("idle");
    expect(vi.getTimerCount()).toBe(0);

    act(() => result.current.onValueChange("health"));
    act(() => vi.advanceTimersByTime(60));
    act(() => result.current.onValueChange("health"));
    act(() => vi.advanceTimersByTime(40));

    expect(result.current).toMatchObject({
      value: "health",
      visited: ["insights", "health"],
      phase: "idle",
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("commits only the last destination after rapid changes", () => {
    const { result } = renderHook(() => useTabTransition("first"));

    act(() => result.current.onValueChange("second"));
    act(() => vi.advanceTimersByTime(60));
    act(() => result.current.onValueChange("third"));
    act(() => vi.advanceTimersByTime(40));

    expect(result.current.value).toBe("first");
    expect(result.current.phase).toBe("exiting");
    expect(result.current.visited).toEqual(["first", "second", "third"]);

    act(() => vi.advanceTimersByTime(60));
    expect(result.current.value).toBe("third");
    expect(result.current.phase).toBe("idle");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels a pending change when the current option is requested again", () => {
    const { result } = renderHook(() => useTabTransition("faqs"));

    act(() => result.current.onValueChange("documents"));
    act(() => vi.advanceTimersByTime(40));
    act(() => result.current.onValueChange("faqs"));

    expect(result.current).toMatchObject({
      value: "faqs",
      visited: ["faqs", "documents"],
      phase: "idle",
    });
    expect(vi.getTimerCount()).toBe(0);

    act(() => vi.advanceTimersByTime(200));
    expect(result.current.value).toBe("faqs");
  });

  it("resolves batched requests using the committed value and the latest destination", () => {
    const { result } = renderHook(() => useTabTransition("first"));

    act(() => {
      result.current.onValueChange("second");
      result.current.onValueChange("first");
      result.current.onValueChange("third");
    });

    expect(result.current.value).toBe("first");
    expect(result.current.visited).toEqual(["first", "second", "third"]);
    expect(vi.getTimerCount()).toBe(1);

    act(() => vi.advanceTimersByTime(100));
    expect(result.current.value).toBe("third");
    expect(result.current.phase).toBe("idle");
  });

  it("removes the pending timer and preference listener when unmounted", () => {
    const preference = mockMotionPreference();
    const { result, unmount } = renderHook(() => useTabTransition("faqs"));

    act(() => result.current.onValueChange("documents"));
    expect(vi.getTimerCount()).toBe(1);
    expect(preference.listeners.size).toBe(1);

    unmount();

    expect(vi.getTimerCount()).toBe(0);
    expect(preference.listeners.size).toBe(0);
    expect(preference.removeEventListener).toHaveBeenCalledWith(
      "change",
      expect.any(Function),
    );

    act(() => {
      preference.change(true);
      result.current.onValueChange("other");
      vi.advanceTimersByTime(200);
    });
    expect(vi.getTimerCount()).toBe(0);
    expect(result.current.value).toBe("faqs");
  });

  it("changes immediately when reduced motion is already preferred", () => {
    mockMotionPreference(true);
    const { result } = renderHook(() => useTabTransition("insights"));

    act(() => result.current.onValueChange("health"));

    expect(result.current).toMatchObject({
      value: "health",
      visited: ["insights", "health"],
      phase: "idle",
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("finishes a pending change immediately if reduced motion becomes preferred", () => {
    const preference = mockMotionPreference();
    const { result } = renderHook(() => useTabTransition("insights"));

    act(() => result.current.onValueChange("health"));
    act(() => vi.advanceTimersByTime(40));
    act(() => preference.change(true));

    expect(result.current.value).toBe("health");
    expect(result.current.phase).toBe("idle");
    expect(vi.getTimerCount()).toBe(0);

    act(() => preference.change(false));
    act(() => result.current.onValueChange("insights"));
    act(() => vi.advanceTimersByTime(60));
    expect(result.current.value).toBe("health");
    expect(result.current.phase).toBe("exiting");

    act(() => vi.advanceTimersByTime(40));
    expect(result.current.value).toBe("insights");
    expect(result.current.phase).toBe("idle");
    expect(result.current.visited).toEqual(["insights", "health"]);
  });

  it("supports legacy media-query listeners and removes them on unmount", () => {
    const preference = mockMotionPreference(false, true);
    const { result, unmount } = renderHook(() => useTabTransition("faqs"));

    act(() => result.current.onValueChange("documents"));
    act(() => preference.change(true));
    expect(result.current.value).toBe("documents");
    expect(vi.getTimerCount()).toBe(0);

    unmount();
    expect(preference.listeners.size).toBe(0);
    expect(preference.removeListener).toHaveBeenCalledWith(expect.any(Function));
  });

  it("still transitions when matchMedia is unavailable", () => {
    Reflect.deleteProperty(window, "matchMedia");
    const { result } = renderHook(() => useTabTransition("faqs"));

    act(() => result.current.onValueChange("documents"));
    expect(result.current.phase).toBe("exiting");

    act(() => vi.advanceTimersByTime(100));
    expect(result.current.value).toBe("documents");
    expect(result.current.phase).toBe("idle");
  });

  it("keeps one active preference subscription after a Strict Mode remount", () => {
    const preference = mockMotionPreference();
    const { result, unmount } = renderHook(() => useTabTransition("faqs"), {
      wrapper: StrictMode,
    });

    expect(preference.listeners.size).toBe(1);
    act(() => result.current.onValueChange("documents"));
    act(() => vi.advanceTimersByTime(100));
    expect(result.current.value).toBe("documents");
    expect(result.current.phase).toBe("idle");

    unmount();
    expect(preference.listeners.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});
