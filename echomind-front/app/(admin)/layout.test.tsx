import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthChangeEvent, Session } from "@supabase/supabase-js";
import { ThemeProvider } from "@/components/theme-provider";
import { SessionExpiredError } from "@/lib/authenticated-fetch";
import AppLayout from "./layout";

const mocks = vi.hoisted(() => ({
  onChange: vi.fn(),
  unsubscribe: vi.fn(),
  me: vi.fn(),
  logout: vi.fn(),
  replace: vi.fn(),
  pathname: vi.fn(),
}));
const router = { replace: mocks.replace };
vi.mock("next/navigation", () => ({ useRouter: () => router, usePathname: mocks.pathname }));
vi.mock("@/lib/supabase", () => ({ supabase: { auth: { onAuthStateChange: mocks.onChange } } }));
vi.mock("@/lib/api", () => ({ authApi: { me: mocks.me, logout: mocks.logout } }));
vi.mock("@/components/ui/sidebar", () => ({
  SidebarProvider: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SidebarTrigger: () => <button>Alternar navegação</button>,
}));
vi.mock("@/components/app-sidebar", () => ({ AppSidebar: () => <nav>Navegação de teste</nav> }));

function PageState() {
  const [value, setValue] = useState(0);
  return <button onClick={() => setValue((count) => count + 1)}>Conteúdo protegido {value}</button>;
}

function emitAuthEvent(event: AuthChangeEvent, session: Partial<Session> | null) {
  act(() => mocks.onChange.mock.calls[0][0](event, session));
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.pathname.mockReturnValue("/dashboard");
  mocks.me.mockResolvedValue({ id: "fixture" });
  mocks.onChange.mockReturnValue({ data: { subscription: { unsubscribe: mocks.unsubscribe } } });
});

describe("Estrutura administrativa e contrato de sessão", () => {
  it("mantém a troca direta e o tema escolhido entre todas as páginas administrativas", async ({ onTestFinished }) => {
    vi.stubGlobal("matchMedia", () => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn() }));
    const root = document.documentElement;
    onTestFinished(() => {
      vi.unstubAllGlobals();
      localStorage.removeItem("theme");
      root.classList.remove("light", "dark");
      root.style.removeProperty("color-scheme");
    });

    const user = userEvent.setup();
    const layout = () => (
      <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
        <AppLayout><PageState /></AppLayout>
      </ThemeProvider>
    );
    const { rerender } = render(layout());
    const button = await screen.findByRole("button", { name: "Ativar tema escuro" });
    await user.click(button);

    for (const path of ["/base-de-conhecimento", "/nao-respondidas", "/agente", "/campi", "/eventos", "/configuracoes"]) {
      mocks.pathname.mockReturnValue(path);
      rerender(layout());
      expect(screen.getByRole("button", { name: "Ativar tema claro" })).toBe(button);
      expect(root).toHaveClass("dark");
      await user.click(button);
      expect(root).toHaveClass("light");
      expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      await user.click(button);
      expect(root).toHaveClass("dark");
    }
  });

  it("aguarda autorização e conserva o estado da página durante a renovação", async () => {
    let resolveMe!: (user: { id: string }) => void;
    mocks.me.mockImplementationOnce(() => new Promise((resolve) => { resolveMe = resolve; }));
    render(<AppLayout><PageState /></AppLayout>);
    expect(screen.queryByText(/Conteúdo protegido/)).not.toBeInTheDocument();

    await act(async () => resolveMe({ id: "fixture" }));
    await userEvent.click(await screen.findByRole("button", { name: "Conteúdo protegido 0" }));
    emitAuthEvent("TOKEN_REFRESHED", { access_token: "renovado" });

    expect(screen.getByRole("button", { name: "Conteúdo protegido 1" })).toBeInTheDocument();
    expect(mocks.me).toHaveBeenCalledOnce();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("redireciona quando a verificação confirma ausência de sessão", async () => {
    mocks.me.mockRejectedValueOnce(new SessionExpiredError());
    render(<AppLayout><PageState /></AppLayout>);

    await waitFor(() => expect(mocks.replace).toHaveBeenCalledWith("/login"));
    expect(screen.queryByText(/Conteúdo protegido/)).not.toBeInTheDocument();
  });

  it("permite repetir a validação após uma falha temporária sem voltar ao login", async () => {
    mocks.me.mockRejectedValueOnce(new Error("Servidor indisponível"));
    render(<AppLayout><PageState /></AppLayout>);
    emitAuthEvent("INITIAL_SESSION", null);

    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível validar sua sessão");
    expect(screen.queryByText(/Conteúdo protegido/)).not.toBeInTheDocument();
    expect(mocks.replace).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByRole("button", { name: "Conteúdo protegido 0" })).toBeInTheDocument();
    expect(mocks.me).toHaveBeenCalledTimes(2);
  });

  it("esconde o conteúdo no logout e libera a assinatura ao desmontar", async () => {
    const { unmount } = render(<AppLayout><PageState /></AppLayout>);
    await screen.findByRole("button", { name: "Conteúdo protegido 0" });

    emitAuthEvent("SIGNED_OUT", null);

    expect(mocks.replace).toHaveBeenCalledWith("/login");
    expect(screen.queryByText(/Conteúdo protegido/)).not.toBeInTheDocument();
    unmount();
    expect(mocks.unsubscribe).toHaveBeenCalledOnce();
  });

  it("mostra carregamento enquanto valida a sessão", () => {
    mocks.me.mockReturnValue(new Promise(() => {}));
    render(<AppLayout><PageState /></AppLayout>);
    expect(screen.getByRole("status")).toHaveTextContent("Carregando o painel");
    expect(screen.queryByText(/Conteúdo protegido/)).not.toBeInTheDocument();
  });
});
