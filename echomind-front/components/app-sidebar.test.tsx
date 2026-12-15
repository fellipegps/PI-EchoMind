import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ pathname: "/dashboard", mobile: false, replace: vi.fn(), logout: vi.fn() }));
const router={replace:state.replace};
vi.mock("next/navigation", () => ({ usePathname: () => state.pathname, useRouter: () => router }));
vi.mock("next/link", () => ({
 default: ({ onClick, onNavigate, ...props }: ComponentProps<"a"> & { onNavigate?: () => void }) => (
  <a {...props} onClick={event => {
   event.preventDefault();
   onClick?.(event);
   onNavigate?.();
  }} />
 ),
}));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => state.mobile }));
vi.mock("@/lib/api", () => ({ authApi: { logout: state.logout } }));
import { AppSidebar } from "./app-sidebar";
import { SidebarProvider, SidebarTrigger } from "./ui/sidebar";
const routes=["/dashboard","/base-de-conhecimento","/campi","/eventos","/nao-respondidas","/agente","/configuracoes"];
beforeEach(() => {
 vi.clearAllMocks();
 vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
 state.mobile = false;
 state.pathname = "/dashboard";
 state.logout.mockResolvedValue(undefined);
});
afterEach(() => { vi.unstubAllGlobals(); });
describe.each(["default", "dashboard"] as const)("Navegação administrativa (%s)", (appearance) => {
 it("preserva os sete destinos atuais e identifica somente a rota atual", () => {
  const {rerender}=render(<SidebarProvider><AppSidebar appearance={appearance} /></SidebarProvider>);
  for(const route of routes){state.pathname=route;rerender(<SidebarProvider><AppSidebar appearance={appearance} /></SidebarProvider>);const links=screen.getAllByRole("link");expect(links.map(l=>l.getAttribute("href")).sort()).toEqual([...routes].sort());expect(links.filter(l=>l.getAttribute("aria-current")==="page").map(l=>l.getAttribute("href"))).toEqual([route]);}
 });
 it("abre o menu móvel, alcança seus destinos e fecha após seleção ou Escape",async()=>{
  state.mobile=true;const user=userEvent.setup();render(<SidebarProvider><SidebarTrigger /><AppSidebar appearance={appearance} /></SidebarProvider>);await user.click(screen.getByRole("button",{name:"Alternar navegação"}));expect(await screen.findByRole("dialog",{name:"Navegação administrativa"})).toBeInTheDocument();expect(screen.getAllByRole("link")).toHaveLength(7);await user.click(screen.getByRole("link",{name:"Eventos"}));await waitFor(()=>expect(screen.queryByRole("dialog")).not.toBeInTheDocument());await user.click(screen.getByRole("button",{name:"Alternar navegação"}));await user.keyboard("{Escape}");await waitFor(()=>expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
 });
 it("aguarda a saída existente e redireciona ao login",async()=>{render(<SidebarProvider><AppSidebar appearance={appearance} /></SidebarProvider>);await userEvent.click(screen.getByRole("button",{name:"Sair"}));await waitFor(()=>expect(state.replace).toHaveBeenCalledWith("/login"));expect(state.logout).toHaveBeenCalledOnce();});

 it("recolhe e reabre no desktop preservando o modo de navegação de cada aparência", async () => {
  const user = userEvent.setup();
  render(
   <SidebarProvider>
    {appearance === "default" && <SidebarTrigger />}
    <AppSidebar appearance={appearance} />
   </SidebarProvider>
  );
  const trigger = screen.getByRole("button", { name: appearance === "dashboard" ? "Recolher menu" : "Alternar navegação" });
  const sidebar = screen.getByRole("navigation", { name: "Navegação administrativa" }).closest('[data-slot="sidebar"]');
  expect(sidebar).toHaveAttribute("data-state", "expanded");
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  if (appearance === "dashboard") {
   expect(trigger.closest('[data-slot="sidebar-header"]')).toBeInTheDocument();
   expect(screen.queryByText("Painel administrativo")).not.toBeInTheDocument();
  }

  await user.click(trigger);
  expect(sidebar).toHaveAttribute("data-state", "collapsed");
  expect(sidebar).toHaveAttribute("data-collapsible", appearance === "dashboard" ? "icon" : "offcanvas");
  expect(trigger).toHaveAttribute("aria-expanded", "false");

  if (appearance === "dashboard") {
   expect(trigger).toHaveAccessibleName("Expandir menu do EchoMind");
   expect(trigger.querySelector("img")).toBeInTheDocument();
   expect(trigger.querySelector("svg")).not.toBeInTheDocument();
   const destinations = [
    ["Dashboard", "/dashboard"],
    ["Base de Conhecimento", "/base-de-conhecimento"],
    ["Não Respondidas", "/nao-respondidas"],
    ["Agente (Chatbot)", "/agente"],
    ["Mapa dos Campi", "/campi"],
    ["Eventos", "/eventos"],
    ["Configurações", "/configuracoes"],
   ];
   expect(screen.getAllByRole("link")).toHaveLength(7);
   for (const [name, href] of destinations) {
    const link = screen.getByRole("link", { name });
    expect(link).toHaveAttribute("href", href);
    expect(link).toHaveAttribute("aria-label", name);
    expect(link.querySelector("svg")).toBeInTheDocument();
   }
   expect(screen.getByRole("link", { name: "Dashboard" })).toHaveAttribute("aria-current", "page");
   const logout = screen.getByRole("button", { name: "Sair" });
   expect(logout).toHaveAttribute("aria-label", "Sair");
   expect(logout.querySelector("svg")).toBeInTheDocument();
  }

  expect(trigger).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(sidebar).toHaveAttribute("data-state", "expanded");
  expect(sidebar).toHaveAttribute("data-collapsible", "");
  expect(trigger).toHaveAttribute("aria-expanded", "true");
  expect(screen.getAllByRole("link").map(link => link.getAttribute("href")).sort()).toEqual([...routes].sort());
  expect(state.logout).not.toHaveBeenCalled();
  expect(state.replace).not.toHaveBeenCalled();
 });
});

describe("Menu recolhido do EchoMind", () => {
 it("abre pela marca e mantém a página atual", async () => {
  state.pathname = "/base-de-conhecimento";
  render(<SidebarProvider defaultOpen={false}><AppSidebar appearance="dashboard" /></SidebarProvider>);

  const logo = screen.getByRole("button", { name: "Expandir menu do EchoMind" });
  await userEvent.click(logo);
  expect(logo).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByRole("link", { current: "page" })).toHaveAttribute("href", state.pathname);
  expect(state.replace).not.toHaveBeenCalled();
 });

 it("expande ao selecionar qualquer destino, inclusive a página atual", async () => {
  const user = userEvent.setup({ skipHover: true });
  render(<SidebarProvider defaultOpen={false}><AppSidebar appearance="dashboard" /></SidebarProvider>);

  for (const link of screen.getAllByRole("link")) {
   await user.click(link);
   const close = screen.getByRole("button", { name: "Recolher menu" });
   expect(close).toHaveAttribute("aria-expanded", "true");
   await user.click(close);
  }
  expect(state.logout).not.toHaveBeenCalled();
 });
});
