import { GeoCampusManager } from "./geo-campus-manager";
import { PageContainer } from "@/components/page-container";
import knowledge from "../base-de-conhecimento/knowledge-base.module.css";
import styles from "./campi.module.css";

export default function CampusesPage() {
  return (
    <PageContainer variant="wide" className={`${knowledge.page} ${styles.page} space-y-0 bg-transparent`}>
      <GeoCampusManager />
    </PageContainer>
  );
}
