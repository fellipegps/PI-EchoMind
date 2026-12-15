import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { publicPortalApi, type PublicEvent } from "@/lib/api";
vi.mock("@/lib/supabase", () => ({ supabase: {} }));

import { PublicEventDetail } from "./public-event-detail";

const event: PublicEvent = {
  id: "event-fixture", title: "Encontro de projetos", course: "Curso institucional",
  location: "Auditório", description: "Descrição completa recebida.", event_type: "evento_social",
  event_date: "2099-08-15", event_end_date: "2099-08-17",
  image_url: "https://example.com/capa.png", link_url: "https://example.com/evento",
};

afterEach(() => vi.restoreAllMocks());

describe("Página pública do evento", () => {
  it("mostra todos os detalhes, inclusive a descrição oculta no card", async () => {
    vi.spyOn(publicPortalApi, "listEvents").mockResolvedValue([{ ...event, id: "outro", title: "Outro" }, event]);
    render(<PublicEventDetail publicSlug="escola" eventId="event-fixture" />);
    expect(await screen.findByRole("heading", { level: 1, name: event.title })).toBeInTheDocument();
    expect(screen.getByText(event.description!)).toBeInTheDocument();
    expect(screen.getByText("15 a 17 de Agosto de 2099")).toBeInTheDocument();
    expect(screen.getByText(event.course)).toBeInTheDocument();
    expect(screen.getByText(event.location)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: event.title })).toHaveAttribute("src", event.image_url);
    expect(screen.getByRole("link", { name: /example\.com/ })).toHaveAttribute("href", event.link_url);
    expect(screen.getByRole("link", { name: "Voltar aos eventos" })).toHaveAttribute("href", "/p/escola?tab=eventos");
    expect(publicPortalApi.listEvents).toHaveBeenCalledWith("escola");
  });

  it("avisa quando o evento saiu da agenda", async () => {
    vi.spyOn(publicPortalApi, "listEvents").mockResolvedValue([]);
    render(<PublicEventDetail publicSlug="escola" eventId="event-fixture" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("não está mais na agenda");
    expect(screen.queryByRole("button", { name: "Tentar novamente" })).not.toBeInTheDocument();
  });

  it("permite tentar de novo após uma falha", async () => {
    const list = vi.spyOn(publicPortalApi, "listEvents").mockRejectedValueOnce(new Error("rede")).mockResolvedValue([event]);
    render(<PublicEventDetail publicSlug="escola" eventId="event-fixture" />);
    fireEvent.click(await screen.findByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByRole("heading", { level: 1, name: event.title })).toBeInTheDocument();
    expect(list).toHaveBeenCalledTimes(2);
  });
});
