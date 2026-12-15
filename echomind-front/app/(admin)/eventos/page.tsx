import { EventsManager } from "./events-manager";
import { PageContainer } from "@/components/page-container";
import knowledge from "../base-de-conhecimento/knowledge-base.module.css";
import styles from "./events.module.css";

export default function EventsPage() {
  return (
    <PageContainer variant="wide" className={`${knowledge.page} ${styles.page} space-y-0 bg-transparent`}>
      <header className={knowledge.heading}>
        <h1>Eventos</h1>
        <p>Gerencie os eventos exibidos no portal público da instituição.</p>
      </header>
      <EventsManager />
    </PageContainer>
  );
}
