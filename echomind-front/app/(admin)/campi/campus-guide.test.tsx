import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CampusGuideView } from "../../(public)/components/campus-guide-view";
import type { MapPlace } from "../../(public)/components/campus-guide/places";

const map = vi.hoisted(() => ({
  select: vi.fn(), refresh: vi.fn(), destroy: vi.fn(),
}));
vi.mock("../../(public)/components/campus-guide/campus-scene.js", () => ({ createDetailedCampus: () => map }));
vi.mock("../../(public)/components/campus-guide/campus-satellite.js", () => ({ createSatelliteMap: () => map }));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));

const building: MapPlace = {
  id: "building:id-a", destinationId: "geometria-a", name: "Bloco A", kind: "Ensino",
  coordinates: [-48, -16], photos: [], description: null, href: "/ficha/bloco-a",
  spaces: [{ name: "Laboratório 12", floor: "Piso 1", description: "Sala A 114", href: "/ficha/lab" }],
};
const point: MapPlace = {
  id: "landmark:praca", name: "Praça", kind: "Ponto", coordinates: [-48, -16],
  photos: [], description: null, href: "/ficha/praca",
};
const props = {
  places: [building, point], modelKey: "campus", showUnlinked: false, placeLinks: {},
  onUnavailable: vi.fn(), focusRequest: { id: building.id },
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", vi.fn(async (path: string) => ({
    ok: true,
    json: async () => path.endsWith("destinations.json")
      ? { destinations: [{ id: building.destinationId, shortName: "A", entry: {} }] }
      : { features: [{ id: building.destinationId, properties: {} }] },
  })));
});
afterEach(() => vi.unstubAllGlobals());

describe("Seleção no guia do campus", () => {
  it("entrega ao painel o ID cadastrado nas duas vistas e fecha também pelo teclado", async () => {
    const onSelectPlace = vi.fn();
    const { container } = render(<CampusGuideView {...props} onSelectPlace={onSelectPlace} />);
    await waitFor(() => expect(onSelectPlace).toHaveBeenCalledWith({ id: building.id, close: expect.any(Function) }));
    const pin = container.querySelector('.map-pin[aria-label="Bloco A"]')!;
    expect(pin).toHaveAttribute("aria-pressed", "true");
    expect(pin).toHaveAttribute("aria-controls", "campus-map-selection");
    expect(container.querySelector("#map-detail")).toHaveAttribute("hidden");
    await waitFor(() => expect(screen.getByRole("button", { name: "Satélite" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Satélite" }));
    fireEvent.click(container.querySelector('.map-pin[aria-label="Praça"]')!);
    expect(onSelectPlace).toHaveBeenLastCalledWith({ id: point.id, close: expect.any(Function) });
    act(() => onSelectPlace.mock.calls.at(-1)![0].close());
    expect(onSelectPlace).toHaveBeenLastCalledWith(null);
    expect(map.select).toHaveBeenLastCalledWith(undefined);
    fireEvent.click(pin);
    fireEvent.keyDown(pin, { key: "Escape" });
    expect(pin).toHaveAttribute("aria-pressed", "false");
    expect(onSelectPlace).toHaveBeenLastCalledWith(null);
    expect(props.onUnavailable).not.toHaveBeenCalled();
  });

  it("mantém a ficha e os links originais no mapa público", async () => {
    render(<CampusGuideView {...props} />);
    expect(await screen.findByRole("link", { name: "Abrir ficha completa" })).toHaveAttribute("href", building.href);
    expect(screen.getByRole("link", { name: /Laboratório 12/ })).toHaveAttribute("href", "/ficha/lab");
    expect(screen.getByText("Sala A 114")).toBeVisible();
  });
});
