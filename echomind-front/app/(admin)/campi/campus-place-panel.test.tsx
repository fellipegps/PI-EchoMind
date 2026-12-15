import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { IndoorSpace, PlacePhoto, PublicPlace } from "@/lib/geocampus-api";
import { CampusPlacePanel } from "./campus-place-panel";

vi.mock("./place-media-manager", () => ({
  PhotoPreview: ({ photo, placeId }: { photo: PlacePhoto; placeId: string }) =>
    <div role="img" aria-label={photo.caption ?? ""} data-place={placeId} />,
}));

const photos = [
  { id: "1", caption: "Fachada", sort_order: 1, url: "" },
  { id: "2", caption: "Entrada", sort_order: 2, url: "" },
];
const room: IndoorSpace = {
  id: "lab", campus_id: "c", building_id: "a", public_code: "lab", name: "Laboratório 12",
  kind: "Laboratório", floor: "Piso 1", description: "Sala A 114", active: true,
  photos: [{ ...photos[0], caption: "Bancadas" }],
};
const data: PublicPlace = {
  campus: { id: "c", name: "Campus", description: null, center_lat: 0, center_lng: 0, active: true, zoom: 17 },
  type: "building", building: null,
  place: { id: "a", campus_id: "c", public_code: "a", name: "Bloco A", category: "Ensino",
    entrance_lat: 0, entrance_lng: 0, description: null, active: true, photos },
  spaces: [room, { ...room, id: "sala", name: "Sala de estudos", description: "Acesso pela escada", photos: [] }],
};
const props = { data, headingRef: null, onClose: vi.fn(), onPreview: vi.fn() };
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const image = () => screen.getByRole("img");

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Ficha do bloco", () => {
  it("expande só um local por vez, troca a galeria e volta ao bloco ao recolher", () => {
    render(<CampusPlacePanel {...props} />);
    const lab = button(/Laboratório 12/);
    const study = button(/Sala de estudos/);
    expect(button("Bloco A")).toHaveAttribute("aria-pressed", "true");
    expect(image()).toHaveAttribute("data-place", "a");
    fireEvent.click(lab);
    expect(lab).toHaveAttribute("aria-expanded", "true");
    expect(document.getElementById(lab.getAttribute("aria-controls")!)).toHaveTextContent("Sala A 114");
    expect(image()).toHaveAttribute("data-place", "lab");
    expect(screen.queryByRole("button", { name: "Próxima foto" })).not.toBeInTheDocument();
    fireEvent.click(study);
    expect(lab).toHaveAttribute("aria-expanded", "false");
    expect(study).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Nenhuma foto registrada")).toBeVisible();
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    fireEvent.click(study);
    expect(study).toHaveAttribute("aria-expanded", "false");
    expect(image()).toHaveAccessibleName("Fachada");
    expect(props.onPreview).not.toHaveBeenCalled();
  });

  it("usa os dados salvos ao receber novas fotos ou remover um local", () => {
    const { rerender } = render(<CampusPlacePanel {...props} />);
    fireEvent.click(button(/Laboratório 12/));
    rerender(<CampusPlacePanel {...props} data={{ ...data, spaces: [{ ...room, photos }] }} />);
    fireEvent.click(button("Foto anterior"));
    expect(image()).toHaveAccessibleName("Entrada");
    rerender(<CampusPlacePanel {...props} data={{ ...data, spaces: [] }} />);
    expect(image()).toHaveAttribute("data-place", "a");
    expect(button("Bloco A")).toHaveAttribute("aria-pressed", "true");
  });

  it("alterna automaticamente, permite pausa e navegação circular pelas setas", () => {
    vi.useFakeTimers();
    render(<CampusPlacePanel {...props} />);
    const tick = () => act(() => { vi.advanceTimersByTime(5000); });
    tick();
    expect(image()).toHaveAccessibleName("Entrada");
    fireEvent.click(button("Pausar carrossel"));
    tick();
    expect(image()).toHaveAccessibleName("Entrada");
    fireEvent.click(button("Próxima foto"));
    expect(image()).toHaveAccessibleName("Fachada");
    fireEvent.keyDown(button("Próxima foto"), { key: "ArrowLeft" });
    expect(image()).toHaveAccessibleName("Entrada");
    fireEvent.click(button("Iniciar carrossel"));
    tick();
    expect(image()).toHaveAccessibleName("Fachada");
  });

  it("respeita a preferência por movimento reduzido e aceita avanço manual", () => {
    vi.useFakeTimers();
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    render(<CampusPlacePanel {...props} />);
    act(() => { vi.advanceTimersByTime(5000); });
    expect(image()).toHaveAccessibleName("Fachada");
    fireEvent.click(button("Próxima foto"));
    expect(image()).toHaveAccessibleName("Entrada");
  });
});
