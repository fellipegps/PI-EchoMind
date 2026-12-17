import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import Link from "next/link";
import { CalendarRange, Map, MessagesSquare, Moon, Sun } from "lucide-react";
import { EchoMindBrand } from "@/components/echomind-brand";
import { EchoMindMark } from "@/components/echomind-mark";
import { cn } from "@/lib/utils";
import { publicPortalApi, type PublicEvent } from "@/lib/api";
import { PublicCampusNavigator, type PublicMapResult } from "./public-campus-navigator";
import { PublicEvents } from "./public-events";
import styles from "./public-portal.module.css";
import kiosk from "./public-chat.module.css";

const NAV_ITEMS = [
  {
    id: "chat", label: "Chat", icon: MessagesSquare,
    title: "Nova conversa?", hint: "O que vamos descobrir hoje?",
    mobileTitle: "Nova conversa?", mobileHint: "O que pretende descobrir hoje?",
  },
  {
    id: "eventos", label: "Eventos", icon: CalendarRange,
    title: "Próximos eventos", hint: "Confira a agenda do campus.",
    mobileTitle: "Eventos do dia", mobileHint: "Não perca sua participação.",
  },
  {
    id: "locais", label: "Locais", icon: Map,
    title: "Mapa do campus", hint: "Encontre blocos e salas.",
    mobileTitle: "Onde estou?", mobileHint: "Use o mapa para descobrir onde e como ir.",
  },
] as const;

export type PortalTabId = (typeof NAV_ITEMS)[number]["id"];

export function PortalShell({ activeTab, onTabChange, companyName, children, publicSlug, privacyHref = "/privacidade", previewTheme, hiddenTabs, map }: {
  activeTab: PortalTabId;
  onTabChange: (tab: PortalTabId) => void;
  companyName: string;
  children: ReactNode;
  publicSlug: string | undefined;
  privacyHref?: string;
  previewTheme?: "light" | "dark";
  /** Abas que não se aplicam à instituição (ex.: Locais sem campus publicado). */
  hiddenTabs?: readonly PortalTabId[];
  /** Mapa público já consultado pelo portal; sem ele o navegador faz a própria consulta. */
  map?: PublicMapResult | null;
}) {
  const [placesDirectory, setPlacesDirectory] = useState<HTMLDivElement | null>(null);
  const [agenda, setAgenda] = useState<{ slug: string; events: PublicEvent[]; error: string }>();
  const [menuOpen, setMenuOpen] = useState(false);
  const [lightTheme, setLightTheme] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const isChat = activeTab === "chat";
  const Content = previewTheme ? "div" : "main";
  const isPlacesTab = activeTab === "locais";
  const studentRail = !previewTheme;
  const showShortcuts = studentRail && !menuOpen;

  useEffect(() => {
    if (!publicSlug) return;
    let cancelled = false;
    publicPortalApi.listEvents(publicSlug)
      .then((events) => {
        if (!cancelled) setAgenda({ slug: publicSlug, events, error: "" });
      })
      .catch(() => {
        if (!cancelled) setAgenda({ slug: publicSlug, events: [], error: "Não foi possível carregar os eventos agora." });
      });
    return () => { cancelled = true; };
  }, [publicSlug]);

  const currentAgenda = agenda?.slug === publicSlug ? agenda : undefined;
  const unavailable = publicSlug === "" ? "Não foi possível acessar o portal da instituição." : "";

  function dismissMenu() {
    setMenuOpen(false);
    menuButton.current?.focus();
  }

  const themeLabel = lightTheme ? "Ativar tema escuro" : "Ativar tema claro";
  const toggleTheme = () => setLightTheme((light) => !light);
  const privacyLink = <Link href={privacyHref} className="underline underline-offset-4">Privacidade e contato sobre dados pessoais</Link>;

  // Um gesto de rolagem começa como um toque. Só dispense o menu se o toque virar clique.
  const closeOnContent = {
    onPointerDown: (event: PointerEvent) => {
      if (event.pointerType === "mouse") setMenuOpen(false);
    },
    onClickCapture: () => setMenuOpen(false),
    onFocus: () => setMenuOpen(false),
  };

  return (
    <div data-slot="portal-shell" className={cn(kiosk.shell, studentRail && kiosk.studentRail)} data-expanded={menuOpen}
      data-preview={Boolean(previewTheme)}
      data-theme={previewTheme ?? (lightTheme ? "light" : "dark")}
      onKeyDown={(event) => { if (menuOpen && event.key === "Escape") dismissMenu(); }}>
      <header className={kiosk.railHeader}>
        {!previewTheme && <h1 className="sr-only">{companyName}</h1>}
        {menuOpen && <span className={kiosk.brand}><EchoMindMark />EchoMind</span>}
        <button type="button" ref={menuButton} className={kiosk.toggle}
          aria-label={menuOpen ? "Fechar menu" : "Abrir menu"} aria-expanded={menuOpen}
          aria-controls="portal-navigation" onClick={() => setMenuOpen(!menuOpen)}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="5.5" strokeLinecap="round" aria-hidden="true">
            <path d="M14.8 4.5h5.6M3.6 12h16.8M3.6 19.5h5.6" />
          </svg>
        </button>
      </header>

      <nav id="portal-navigation" aria-label="Navegação principal" className={kiosk.rail}>
        <div className={cn(kiosk.links, showShortcuts && kiosk.shortcuts)}>
          {NAV_ITEMS.filter(({ id }) => !hiddenTabs?.includes(id)).map(({ id, label, icon: Icon, title, hint, mobileTitle, mobileHint }) => (
            <button key={id} type="button" className={kiosk.railButton}
              title={menuOpen || showShortcuts ? undefined : label}
              aria-label={label}
              aria-describedby={showShortcuts || (menuOpen && !previewTheme) ? `shortcut-${id}` : undefined}
              aria-current={activeTab === id ? "page" : undefined}
              onClick={() => {
                setMenuOpen(false);
                onTabChange(id);
              }}>
              <Icon aria-hidden="true" />
              <span className={menuOpen ? kiosk.linkLabel : "sr-only"}>{label}</span>
              {menuOpen && !previewTheme && (
                <span id={`shortcut-${id}`} className={kiosk.mobileCaption}>
                  <strong>{mobileTitle}</strong>
                  <span>{mobileHint}</span>
                </span>
              )}
              {showShortcuts && (
                <span id={`shortcut-${id}`} role="tooltip" className={kiosk.shortcutHint}>
                  <strong>{title}</strong>
                  <span>{hint}</span>
                </span>
              )}
            </button>
          ))}
        </div>
      </nav>

      {/* Com o menu aberto, Tab chega às ações antes de passar pelo tema. */}
      {!previewTheme && (
        <button type="button" className={kiosk.mobileTheme} role="switch" aria-label="Tema claro"
          aria-checked={lightTheme} title={themeLabel} onClick={toggleTheme}>
          {lightTheme ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
        </button>
      )}

      {!previewTheme && menuOpen && (
        <footer className={kiosk.railFooter}>
          <button type="button" className={kiosk.themeToggle} aria-label={themeLabel} title={themeLabel}
            onClick={toggleTheme}>
            {lightTheme ? <Moon aria-hidden="true" /> : <Sun aria-hidden="true" />}
          </button>
          {isChat && privacyLink}
        </footer>
      )}

      {!isPlacesTab ? (
        <Content className={isChat ? kiosk.chatMain : kiosk.section} {...closeOnContent}>
          {isChat ? children : (
            <PublicEvents companyName={companyName} events={currentAgenda?.events ?? []}
              publicSlug={previewTheme ? undefined : publicSlug}
              loading={!currentAgenda && !unavailable} error={currentAgenda?.error || unavailable} />
          )}
        </Content>
      ) : (
        <div className={cn(kiosk.section, styles.mapContent)} {...closeOnContent}>
          <header className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-4 border-b border-border bg-background pb-4 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[calc(1rem+env(safe-area-inset-top))] sm:pl-[max(1.5rem,env(safe-area-inset-left))] sm:pr-[max(1.5rem,env(safe-area-inset-right))] max-lg:gap-y-2 max-lg:pb-2 max-lg:pt-[calc(0.5rem+env(safe-area-inset-top))]">
            <EchoMindBrand className="text-lg leading-6 lg:hidden" />
            <div className={cn(styles.institution, "col-span-2 min-w-0 space-y-1 lg:col-span-1 max-lg:space-y-0")}>
              <p className="text-xs leading-4 font-medium text-muted-foreground max-lg:hidden">Portal do estudante</p>
              <p className="text-2xl leading-8 font-[650] tracking-[-0.7px] [overflow-wrap:anywhere] max-lg:text-base max-lg:leading-5">{companyName}</p>
            </div>
            <span className="col-start-2 row-start-1 inline-flex items-center gap-2 rounded-full bg-accent px-3 py-1.5 text-xs leading-4 font-medium text-accent-foreground">
              <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-primary" />Assistente online
            </span>
          </header>

          {/* Como no painel administrativo: o mapa à esquerda e a lista de blocos à direita. */}
          <Content className={styles.mapWorkspace}>
            <section className={styles.mapPanel} aria-labelledby="places-title">
              <h2 id="places-title" className="sr-only">Locais do campus</h2>
              {publicSlug ? (
                <PublicCampusNavigator publicSlug={publicSlug} directoryTarget={placesDirectory} map={map}
                  preview={Boolean(previewTheme)} />
              ) : (
                <p role={unavailable ? "alert" : "status"} className="p-4">{unavailable || "Carregando mapa do campus…"}</p>
              )}
            </section>
            <div id="portal-campus-directory" ref={setPlacesDirectory} className={styles.directoryPanel} />
          </Content>
          {!previewTheme && <footer className="px-4 py-3 text-sm text-muted-foreground sm:px-6">{privacyLink}</footer>}
        </div>
      )}
    </div>
  );
}
