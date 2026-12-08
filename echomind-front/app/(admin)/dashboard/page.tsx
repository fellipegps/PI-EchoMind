"use client";

import React, { useEffect, useState } from "react";
import { MessageCircle, MessageCircleQuestion, Clock, ThumbsUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/page-header";
import { PageContainer } from "@/components/page-container";
import { dashboardApi } from "@/lib/api";
import type { DashboardData } from "@/lib/api";
import { RagMetricsSection } from "./rag-metrics-section";
import { MetricCard } from "./metric-card";
import { DashboardCharts } from "./dashboard-charts";

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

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

  if (loading) {
    return (
      <PageContainer>
        <PageHeader title="Dashboard de Insights" description="Visão geral das interações com o Agente de IA" />
        <div role="status" aria-label="Carregando indicadores do dashboard">
          <span className="sr-only">Carregando indicadores do dashboard...</span>
          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-4">
            {Array.from({ length: 4 }, (_, index) => <Skeleton key={index} className="h-40" />)}
          </div>
          <div className="mt-6 grid grid-cols-1 gap-6 xl:grid-cols-2">
            <Skeleton className="h-96" /><Skeleton className="h-96" />
          </div>
        </div>
      </PageContainer>
    );
  }

  const metricsWindow = data?.metrics_window_days;
  const satisfaction = failed ? "—"
    : data?.satisfaction_rate == null ? "Sem avaliações"
    : `${data.satisfaction_rate.toLocaleString("pt-BR")}%`;

  return (
    <PageContainer>
      <PageHeader title="Dashboard de Insights" description="Visão geral das interações com o Agente de IA" />

      {failed ? (
        <div role="alert" className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-destructive p-4 text-sm text-destructive">
          <span>Não foi possível carregar os indicadores do atendimento. Os valores abaixo não refletem o uso real.</span>
          <Button type="button" variant="outline" onClick={() => { setLoading(true); setAttempt((value) => value + 1); }}>Tentar novamente</Button>
        </div>
      ) : null}

      <div className="grid min-w-0 grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard label={metricsWindow ? `Perguntas nos últimos ${metricsWindow} dias` : "Interações no histórico retido"} value={failed ? "—" : data?.total_questions.toLocaleString("pt-BR") ?? "0"} icon={MessageCircle} />
        <MetricCard label="Pendentes de triagem" value={failed ? "—" : data?.unanswered_questions.toLocaleString("pt-BR") ?? "0"} icon={MessageCircleQuestion} tone="destructive" />
        <MetricCard label="Tempo Médio de Resposta" value={data?.avg_response_time ?? "—"} icon={Clock} tone="success" />
        <MetricCard label={metricsWindow ? `Satisfação nos últimos ${metricsWindow} dias` : "Satisfação no histórico retido"} value={satisfaction} icon={ThumbsUp} />
      </div>

      <DashboardCharts daily_interactions={data?.daily_interactions ?? []} top_faqs={data?.top_faqs ?? []} />
      <RagMetricsSection />
    </PageContainer>
  );
}
