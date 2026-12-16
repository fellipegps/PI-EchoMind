"use client";

import { useEffect, useState } from "react";
import { Activity, ChartNoAxesCombined, TriangleAlert, MessageCircle, MessageCircleQuestion, Clock, ThumbsUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { MotionTabsTrigger, SlidingTabsList, TabContentTransition } from "@/components/tab-motion";
import { useTabTransition } from "@/hooks/use-tab-transition";
import { dashboardApi } from "@/lib/api";
import type { DashboardData } from "@/lib/api";
import { RagMetricsSection } from "./rag-metrics-section";
import { MetricCard } from "./metric-card";
import { DashboardCharts } from "./dashboard-charts";
import styles from "./dashboard.module.css";

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const { value: tab, onValueChange: setTab, phase } = useTabTransition("insights");

  useEffect(() => {
    dashboardApi
      .get()
      .then((result) => {
        setData(result);
        setFailed(false);
      })
      .catch(() => {
        // Zeros seriam lidos como "nenhum uso": mostra a falha e mantém o layout vazio.
        setFailed(true);
        setData({
          total_questions: 0,
          unanswered_questions: 0,
          avg_response_time: "—",
          satisfaction_rate: null,
          daily_interactions: [],
          top_faqs: [],
        });
      })
      .finally(() => setLoading(false));
  }, [attempt]);

  const metricsWindow = data?.metrics_window_days;
  const satisfaction = failed ? "—"
    : data?.satisfaction_rate == null ? "Sem avaliações"
    : `${data.satisfaction_rate.toLocaleString("pt-BR")}%`;

  return (
    <div className={styles.dashboard}>
      <Tabs value={tab} onValueChange={setTab} className={styles.tabs}>
        <SlidingTabsList value={tab} aria-label="Visões do dashboard" className={styles.tabList}>
          <MotionTabsTrigger onSelect={setTab} value="insights" className={styles.tab}><ChartNoAxesCombined aria-hidden="true" />Insights</MotionTabsTrigger>
          <MotionTabsTrigger onSelect={setTab} value="health" className={styles.tab}><Activity aria-hidden="true" />Saúde</MotionTabsTrigger>
        </SlidingTabsList>
        <TabContentTransition phase={phase}>
        <TabsContent value="insights" forceMount hidden={tab !== "insights"} className={styles.tabPanel}>
          <header className={styles.heading}>
            <h1>Dashboard de Insights</h1>
            <p>Visão geral das interações com o Agente de IA</p>
          </header>
          {loading ? <DashboardLoading /> : <>
            {failed ? (
              <div role="alert" className={styles.failure}>
                <span className="flex items-center gap-2"><TriangleAlert aria-hidden="true" />Não foi possível carregar os indicadores do atendimento. Os valores abaixo não refletem o uso real.</span>
                <Button type="button" variant="outline" onClick={() => { setLoading(true); setAttempt((value) => value + 1); }}>Tentar novamente</Button>
              </div>
            ) : null}
            <div className={styles.metrics}>
              <MetricCard label={metricsWindow ? `Perguntas nos últimos ${metricsWindow} dias` : "Interações no histórico retido"} value={failed ? "—" : data?.total_questions.toLocaleString("pt-BR") ?? "0"} icon={MessageCircle} />
              <MetricCard label="Pendentes de triagem" value={failed ? "—" : data?.unanswered_questions.toLocaleString("pt-BR") ?? "0"} icon={MessageCircleQuestion} tone="destructive" />
              <MetricCard label="Tempo Médio de Resposta" value={data?.avg_response_time ?? "—"} icon={Clock} tone="success" />
              <MetricCard label={metricsWindow ? `Satisfação nos últimos ${metricsWindow} dias` : "Satisfação no histórico retido"} value={satisfaction} icon={ThumbsUp} />
            </div>
            <DashboardCharts daily_interactions={data?.daily_interactions ?? []} top_faqs={data?.top_faqs ?? []} />
          </>}
        </TabsContent>
        <TabsContent value="health" forceMount hidden={tab !== "health"} className={styles.tabPanel}>
          <h1 className="sr-only">Saúde do sistema</h1>
          {loading ? <DashboardLoading /> : <RagMetricsSection />}
        </TabsContent>
        </TabContentTransition>
      </Tabs>
    </div>
  );
}

function DashboardLoading() {
  return (
    <div role="status" aria-label="Carregando indicadores do dashboard">
      <span className="sr-only">Carregando indicadores do dashboard...</span>
      <div className={styles.metrics}>
        {Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className={`h-36 ${styles.skeleton}`} />)}
      </div>
      <div className={styles.panels}>
        <Skeleton className={`h-96 ${styles.skeleton}`} /><Skeleton className={`h-96 ${styles.skeleton}`} />
      </div>
    </div>
  );
}
