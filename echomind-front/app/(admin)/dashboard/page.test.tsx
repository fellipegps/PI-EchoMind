import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({ get: vi.fn(), getRagMetrics: vi.fn() }));
vi.mock("@/lib/api", () => ({ dashboardApi: api }));
// Chart geometry and tooltips are verified in the browser; jsdom has no layout.
vi.mock("recharts", async (importOriginal) => ({
  ...await importOriginal<typeof import("recharts")>(),
  ResponsiveContainer: () => null,
}));

import DashboardPage from "./page";

const question = "Como consultar os procedimentos institucionais de matrícula, transferência e bolsas de estudo para o próximo semestre?";
const dashboard = {
  metrics_window_days: 30,
  total_questions: 1234567890,
  unanswered_questions: 12345,
  avg_response_time: "1,25 s",
  satisfaction_rate: 92.5,
  daily_interactions: [{ date: "12/10", count: 123456 }],
  top_faqs: [{ question, count: 12345 }],
};

describe("DashboardPage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.get.mockResolvedValue(dashboard);
    api.getRagMetrics.mockResolvedValue({ has_data: false });
  });

  it("mantém os quatro indicadores, unidades, séries e acesso à FAQ completa", async () => {
    const user = userEvent.setup();
    render(<DashboardPage />);
    expect(await screen.findByText("1.234.567.890")).toBeInTheDocument();
    expect(screen.getByText("Perguntas nos últimos 30 dias")).toBeInTheDocument();
    expect(screen.getByText("Satisfação nos últimos 30 dias")).toBeInTheDocument();
    expect(screen.getByText("Pendentes de triagem")).toBeInTheDocument();
    expect(screen.getByText("12.345")).toBeInTheDocument();
    expect(screen.getByText("1,25 s")).toBeInTheDocument();
    expect(screen.getByText("92,5%")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "FAQs Mais Acessadas" })).toBeInTheDocument();
    const summary = screen.getByText("Ver perguntas completas e consultas");
    await user.click(summary);
    expect(summary.parentElement).toHaveAttribute("open");
    expect(screen.getByText(question)).toBeVisible();
    expect(screen.getByText("12.345 consultas")).toBeVisible();
    expect(screen.getByText("12/10")).toBeInTheDocument();
    expect(screen.getByText("123.456 perguntas")).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.getRagMetrics).toHaveBeenCalledWith(30);
  });

  it("mostra a falha principal sem fingir zero uso e sem ocultar o estado RAG independente", async () => {
    api.get.mockRejectedValueOnce(new Error("detalhe interno principal"));
    api.getRagMetrics.mockRejectedValue(new Error("detalhe interno RAG"));
    const user = userEvent.setup();
    render(<DashboardPage />);
    expect(await screen.findByText(/Não foi possível carregar os indicadores do atendimento/)).toBeInTheDocument();
    expect(screen.getAllByText("—")).toHaveLength(4);
    expect(screen.queryByText("0%")).not.toBeInTheDocument();
    expect(screen.getAllByText("Nenhum dado disponível ainda.")).toHaveLength(2);
    await user.click(screen.getByRole("tab", { name: "Saúde" }));
    await waitFor(() => expect(screen.getByText("Não foi possível carregar as métricas do RAG.")).toBeVisible());
    expect(screen.queryByText(/detalhe interno/)).not.toBeInTheDocument();
    expect(screen.queryByText("1.284")).not.toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Insights" }));
    const failure = await screen.findByText(/Não foi possível carregar os indicadores do atendimento/);
    await waitFor(() => expect(failure).toBeVisible());
    await user.click(within(failure.parentElement!).getByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByText("1.234.567.890")).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it("mostra sem avaliações em vez de 0% quando ninguém avaliou", async () => {
    api.get.mockResolvedValue({ ...dashboard, satisfaction_rate: null, feedback_count: 0 });
    render(<DashboardPage />);
    expect(await screen.findByText("Sem avaliações")).toBeInTheDocument();
    expect(screen.queryByText("0%")).not.toBeInTheDocument();
  });

  it("mantém os indicadores disponíveis durante carregamento e falha RAG", async () => {
    const user = userEvent.setup();
    let reject!: (error: Error) => void;
    api.getRagMetrics.mockReturnValue(new Promise((_, rejectPromise) => { reject = rejectPromise; }));
    render(<DashboardPage />);
    expect(await screen.findByText("1.234.567.890")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Saúde" }));
    expect(await screen.findByRole("status")).toHaveTextContent("Carregando métricas do RAG...");
    await act(async () => reject(new Error("interno")));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Insights" }));
    await waitFor(() => expect(screen.getByText("1.234.567.890")).toBeVisible());
    expect(api.get).toHaveBeenCalledTimes(1);
  });

  it("alterna as abas por teclado sem repetir consultas e conserva os detalhes de Insights", async () => {
    const user = userEvent.setup();
    render(<DashboardPage />);
    expect(await screen.findByText("1.234.567.890")).toBeVisible();
    await screen.findByText("Nenhuma métrica operacional nos últimos 30 dias.");

    const insights = screen.getByRole("tab", { name: "Insights" });
    const health = screen.getByRole("tab", { name: "Saúde" });
    expect(insights).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tabpanel", { name: "Insights" })).toBeVisible();
    expect(screen.queryByRole("tabpanel", { name: "Saúde" })).not.toBeInTheDocument();

    const summary = screen.getByText("Ver perguntas completas e consultas");
    await user.click(summary);
    expect(screen.getByText(question)).toBeVisible();
    await user.click(insights);
    await user.keyboard("{ArrowRight}");

    expect(health).toHaveFocus();
    await waitFor(() => expect(health).toHaveAttribute("aria-selected", "true"));
    expect(screen.getByRole("tabpanel", { name: "Saúde" })).toBeVisible();
    expect(screen.queryByRole("tabpanel", { name: "Insights" })).not.toBeInTheDocument();
    expect(screen.getByText("Nenhuma métrica operacional nos últimos 30 dias.")).toBeVisible();
    expect(screen.getByText("1.234.567.890")).not.toBeVisible();

    await user.keyboard("{ArrowLeft}");
    expect(insights).toHaveFocus();
    await waitFor(() => expect(insights).toHaveAttribute("aria-selected", "true"));
    expect(screen.getByRole("tabpanel", { name: "Insights" })).toBeVisible();
    expect(summary.parentElement).toHaveAttribute("open");
    expect(screen.getByText(question)).toBeVisible();
    expect(screen.getByText("1.234.567.890")).toBeVisible();
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.getRagMetrics).toHaveBeenCalledTimes(1);
    expect(api.getRagMetrics).toHaveBeenCalledWith(30);
  });
});
