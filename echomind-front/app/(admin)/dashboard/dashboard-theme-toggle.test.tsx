import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "@/components/theme-provider";
import { DashboardThemeToggle } from "./dashboard-theme-toggle";

const root = document.documentElement;

function renderToggle({ dark = false } = {}) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query === "(prefers-color-scheme: dark)" && dark,
    addListener: vi.fn(),
    removeListener: vi.fn(),
  }));
  render(
    <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
      <DashboardThemeToggle />
    </ThemeProvider>
  );
  return screen.getByRole("button");
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.removeItem("theme");
  root.classList.remove("light", "dark");
  root.style.removeProperty("color-scheme");
});

describe("Tema do dashboard", () => {
  it("troca ícone e tema em um clique e permite voltar pelo teclado sem abrir menu", async () => {
    const user = userEvent.setup();
    const button = renderToggle();
    expect(button).toHaveAccessibleName("Ativar tema escuro");
    expect(button.querySelector(".lucide-sun")).toBeInTheDocument();

    await user.click(button);
    expect(root).toHaveClass("dark");
    expect(button.querySelector(".lucide-moon")).toBeInTheDocument();
    expect(button).toHaveAccessibleName("Ativar tema claro");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(localStorage.getItem("theme")).toBe("dark");

    await user.keyboard("{Enter}");
    expect(root).toHaveClass("light");
    expect(localStorage.getItem("theme")).toBe("light");
  });

  it("aceita dois cliques seguidos sem bloquear a volta ao tema inicial", async () => {
    const button = renderToggle();
    await userEvent.dblClick(button);
    expect(root).toHaveClass("light");
    expect(localStorage.getItem("theme")).toBe("light");
  });

  it("permite escolher o tema claro quando o sistema usa o tema escuro", async () => {
    const button = renderToggle({ dark: true });
    expect(button).toHaveAccessibleName("Ativar tema claro");
    await userEvent.click(button);
    expect(root).toHaveClass("light");
  });
});
