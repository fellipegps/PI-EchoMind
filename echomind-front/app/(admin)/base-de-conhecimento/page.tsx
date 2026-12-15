"use client";

import { Tabs, TabsContent } from "@/components/ui/tabs";
import { MotionTabsTrigger, SlidingTabsList, TabContentTransition } from "@/components/tab-motion";
import { useTabTransition } from "@/hooks/use-tab-transition";
import { BookOpen, FileText } from "lucide-react";
import { FaqTab } from "./components/faq-tab";
import { DocumentTab } from "./components/document-tab";
import styles from "./knowledge-base.module.css";

export default function KnowledgeBasePage() {
  const { value: tab, onValueChange: setTab, phase, visited } = useTabTransition("faqs");
  return (
    <div className={styles.page}>
      <Tabs value={tab} onValueChange={setTab} className={styles.tabs}>
        <SlidingTabsList value={tab} indicator="pill" aria-label="Áreas da base de conhecimento" className={styles.tabList}>
          <MotionTabsTrigger onSelect={setTab} value="faqs" className={styles.tab}>
            <BookOpen aria-hidden="true" className="h-4 w-4" /> FAQs
          </MotionTabsTrigger>
          <MotionTabsTrigger onSelect={setTab} value="documents" className={styles.tab}>
            <FileText aria-hidden="true" className="h-4 w-4" /> Documentos
          </MotionTabsTrigger>
        </SlidingTabsList>

        <header className={styles.heading}>
          <h1>Base de Conhecimento</h1>
          <p>Gerencie os documentos, organize as respostas e escolha quais FAQs exibir no chatbot.</p>
        </header>

        <TabContentTransition phase={phase}>
        <TabsContent value="faqs" forceMount hidden={tab !== "faqs"} className={styles.tabPanel}>
          <FaqTab />
        </TabsContent>

        <TabsContent value="documents" forceMount hidden={tab !== "documents"} className={styles.tabPanel}>
          {visited.includes("documents") && <DocumentTab active={tab === "documents"} />}
        </TabsContent>
        </TabContentTransition>
      </Tabs>
    </div>
  );
}
