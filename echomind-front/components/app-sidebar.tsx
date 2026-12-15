"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { LayoutDashboard, HelpCircle, Bot, Settings, LogOut, Database, MapPinned, CalendarDays, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { EchoMindBrand } from "@/components/echomind-brand";
import { EchoMindMark } from "@/components/echomind-mark";
import { EchoMindMenuIcon } from "@/components/echomind-menu-icon";
import { Button } from "@/components/ui/button";
import { authApi } from "@/lib/api";
import styles from "./dashboard-sidebar.module.css";

const menuGroups = [
  { title: "Geral", items: [
    { title: "Dashboard", url: "/dashboard", icon: LayoutDashboard },
    { title: "Base de Conhecimento", url: "/base-de-conhecimento", icon: Database },
    { title: "Não Respondidas", url: "/nao-respondidas", icon: HelpCircle },
    { title: "Agente (Chatbot)", url: "/agente", icon: Bot },
  ] },
  { title: "Campus e eventos", items: [
    { title: "Mapa dos Campi", url: "/campi", icon: MapPinned },
    { title: "Eventos", url: "/eventos", icon: CalendarDays },
  ] },
  { title: "Sistema", items: [
    { title: "Configurações", url: "/configuracoes", icon: Settings },
  ] },
];

const menuControl = "h-auto min-h-11 gap-3 px-3 py-3 text-sm leading-5 data-[active=false]:hover:bg-transparent focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar scroll-my-2 [&>svg]:size-5 [&>span:last-child]:overflow-visible [&>span:last-child]:whitespace-normal motion-reduce:transition-none";

function DashboardNavigation({ pathname, children }: { pathname: string; children: ReactNode }) {
  const { state } = useSidebar();
  const navigationRef = useRef<HTMLElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const navigation = navigationRef.current;
    const indicator = indicatorRef.current;
    if (!navigation || !indicator) return;

    const activeLink = navigation.querySelector<HTMLElement>('[aria-current="page"]');
    if (!activeLink) {
      delete navigation.dataset.indicatorReady;
      return;
    }

    const alignIndicator = () => {
      const target = activeLink.getBoundingClientRect();
      const origin = navigation.getBoundingClientRect();
      if (!target.height) return;
      indicator.style.transform = `translateY(${target.top - origin.top}px)`;
      indicator.style.height = `${target.height}px`;
      navigation.dataset.indicatorReady = "true";
    };

    alignIndicator();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(alignIndicator);
    observer?.observe(navigation);
    observer?.observe(activeLink);
    window.addEventListener("resize", alignIndicator);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", alignIndicator);
    };
  }, [pathname, state]);

  return (
    <nav ref={navigationRef} aria-label="Navegação administrativa" className={styles.navigation}>
      <span ref={indicatorRef} aria-hidden="true" className={styles.activeIndicator} />
      {children}
    </nav>
  );
}

export function AppSidebar({ appearance = "default" }: { appearance?: "default" | "dashboard" }) {
  const pathname = usePathname();
  const router = useRouter();
  const { isMobile, setOpenMobile, setOpen, state } = useSidebar();

  const handleLogout = async () => {
    await authApi.logout();
    router.replace("/login");
  };

  if (appearance === "dashboard") {
    const collapsed = !isMobile && state === "collapsed";

    const handleNavigation = () => {
      if (isMobile) setOpenMobile(false);
      else if (collapsed) setOpen(true);
    };

    return (
      <Sidebar collapsible="icon">
        <div className={styles.panel} data-collapsed={collapsed}>
          <SidebarHeader className={styles.header}>
            <div className={styles.brandRow}>
              {!collapsed && <EchoMindMark />}
              <span className={styles.wordmark} aria-hidden={collapsed}>EchoMind</span>
              <SidebarTrigger
                type="button"
                className={collapsed ? styles.expand : styles.toggle}
                aria-label={collapsed ? "Expandir menu do EchoMind" : isMobile ? "Fechar navegação" : "Recolher menu"}
                title={collapsed ? "Expandir menu" : "Recolher menu"}
              >
                {collapsed ? <EchoMindMark /> : <EchoMindMenuIcon />}
              </SidebarTrigger>
            </div>
          </SidebarHeader>
          <SidebarContent className={styles.content}>
            <DashboardNavigation pathname={pathname}>
              {menuGroups.map((group) => <SidebarGroup key={group.title} className="p-0">
                <SidebarGroupLabel className={styles.groupLabel}>{group.title}</SidebarGroupLabel>
                <SidebarGroupContent>
                  <SidebarMenu className={styles.menu}>
                    {group.items.map((item) => {
                      const isActive = pathname === item.url;
                      return <SidebarMenuItem key={item.url}>
                        <SidebarMenuButton asChild isActive={isActive} tooltip={isMobile ? undefined : item.title}
                          className={`${menuControl} group-data-[collapsible=icon]:size-auto! group-data-[collapsible=icon]:p-0! ${styles.menuButton}`}>
                          <Link href={item.url} aria-label={item.title} aria-current={isActive ? "page" : undefined} onNavigate={handleNavigation}>
                            <item.icon aria-hidden="true" />
                            <span className={styles.menuLabel}>{item.title}</span>
                          </Link>
                        </SidebarMenuButton>
                      </SidebarMenuItem>;
                    })}
                  </SidebarMenu>
                </SidebarGroupContent>
              </SidebarGroup>)}
            </DashboardNavigation>
          </SidebarContent>
          <SidebarFooter className={styles.footer}>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton onClick={handleLogout} aria-label="Sair" tooltip={isMobile ? undefined : "Sair"}
                  className={`${menuControl} group-data-[collapsible=icon]:size-auto! group-data-[collapsible=icon]:p-0! ${styles.menuButton}`}>
                  <LogOut aria-hidden="true" />
                  <span className={styles.menuLabel}>Sair</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            </SidebarMenu>
          </SidebarFooter>
        </div>
      </Sidebar>
    );
  }

  return (
    <Sidebar className="border-sidebar-border">
      <SidebarHeader className="gap-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <EchoMindBrand />
          {isMobile && <Button type="button" variant="ghost" size="icon" aria-label="Fechar navegação" onClick={() => setOpenMobile(false)}><X aria-hidden="true" /></Button>}
        </div>
        <p className="text-xs leading-4 text-muted-foreground">Painel administrativo</p>
      </SidebarHeader>
      <SidebarSeparator />
      <SidebarContent className="gap-4 px-2 py-4">
        <nav aria-label="Navegação administrativa" className="space-y-4">
          {menuGroups.map((group) => <SidebarGroup key={group.title} className="p-0">
            <SidebarGroupLabel className="px-3 text-xs leading-4 font-medium tracking-wider text-muted-foreground uppercase">{group.title}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => {
                  const isActive = pathname === item.url;
                  return <SidebarMenuItem key={item.url}>
                    <SidebarMenuButton asChild isActive={isActive} className={menuControl}>
                      <Link href={item.url} aria-current={isActive ? "page" : undefined} onClick={() => { if (isMobile) setOpenMobile(false); }}>
                        <item.icon aria-hidden="true" />
                        <span>{item.title}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>;
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>)}
        </nav>
      </SidebarContent>
      <SidebarFooter className="border-t border-sidebar-border p-2">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton onClick={handleLogout} className={`${menuControl} text-destructive hover:text-destructive`}>
              <LogOut aria-hidden="true" />
              <span>Sair</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}
