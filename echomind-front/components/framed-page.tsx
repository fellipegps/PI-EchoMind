import type { ReactNode } from "react";
import { EchoMindBrand } from "@/components/echomind-brand";
import styles from "./framed-page.module.css";

export { styles as framedPage };

/** Página pública fora do portal: moldura grafite, marca e superfície marfim. */
export function FramedPage({ children, actions, footer, width = "reading", fixedTopbar = false }: {
  children: ReactNode;
  /** Links no topo, à direita da marca (ex.: voltar ao portal). */
  actions?: ReactNode;
  footer?: ReactNode;
  width?: "narrow" | "reading" | "wide";
  /** Marca e ações ficam paradas no topo; só a superfície rola. */
  fixedTopbar?: boolean;
}) {
  return (
    <div className={styles.frame} data-fixed-topbar={fixedTopbar || undefined}>
      <header className={styles.topbar}>
        <EchoMindBrand />
        {actions}
      </header>
      <main className={styles.surface} data-width={width}>{children}</main>
      {footer ? <footer className={styles.footer}>{footer}</footer> : null}
    </div>
  );
}
