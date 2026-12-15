import { render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { PublicGeoCampus } from "@/lib/geocampus-api";
import { anapolisDestinations } from "./campus-guide/places";
import { PublicCampusDestination } from "./public-campus-destination";

const destination = anapolisDestinations.find((item) => item.id === "bloco-a")!;
const map: PublicGeoCampus = {
  campuses: [{ id: "anapolis", name: "Campus Anápolis", description: null, center_lat: -16.294, center_lng: -48.944, zoom: 17, active: true, model_key: "anapolis" }],
  buildings: [], landmarks: [], spaces: [],
};

const mocks = vi.hoisted(() => ({ getInstitution: vi.fn(), publicMap: vi.fn() }));
vi.mock("@/lib/api", () => ({ publicPortalApi: { getInstitution: mocks.getInstitution } }));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/lib/geocampus-api", async (original) => ({
  ...await original<typeof import("@/lib/geocampus-api")>(),
  geoCampusApi: { publicMap: mocks.publicMap },
}));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.publicMap.mockResolvedValue(map);
});

it("abre a ficha diretamente com laboratórios e acesso do campus legado", async () => {
  mocks.getInstitution.mockResolvedValue({ company_name: "UniEVANGÉLICA" });

  render(<PublicCampusDestination publicSlug="unievangelica" destination={destination} />);

  expect(await screen.findByRole("heading", { name: "Bloco A" })).toBeInTheDocument();
  expect(screen.getByText("Campus Anápolis")).toBeVisible();
  expect(screen.getByText(/Laboratório 12/)).toBeVisible();
  expect(screen.getByRole("heading", { name: "Referência de acesso" })).toBeVisible();
  expect(screen.getByRole("link", { name: /Voltar aos locais/ })).toHaveAttribute("href", "/p/unievangelica?tab=locais");
});

it("usa a referência de acesso cadastrada pela instituição no lugar da maquete", async () => {
  mocks.getInstitution.mockResolvedValue({ company_name: "UniEVANGÉLICA" });
  const block = { id: "b-a", campus_id: "anapolis", public_code: "b-a", name: "Bloco A", description: null, category: "bloco",
    model_destination_id: "bloco-a", entrance_lat: 0, entrance_lng: 0, active: true, photos: [],
    access_status: "confirmed" as const, access_description: "Entrada principal pela rampa." };
  mocks.publicMap.mockResolvedValue({ ...map, campuses: [{ ...map.campuses[0], model_defaults_applied: true }], buildings: [block] });

  render(<PublicCampusDestination publicSlug="unievangelica" destination={destination} />);

  expect(await screen.findByText("Entrada principal pela rampa.")).toBeVisible();
  expect(screen.getByText("Entrada confirmada")).toBeVisible();
  expect(screen.queryByText(destination.entry.description)).not.toBeInTheDocument();
});

it("não disponibiliza a ficha da maquete em outro portal", async () => {
  mocks.getInstitution.mockResolvedValue({ company_name: "Instituição de teste" });
  mocks.publicMap.mockResolvedValue({ ...map, campuses: [{ ...map.campuses[0], model_key: null }] });

  render(<PublicCampusDestination publicSlug="outra" destination={destination} />);

  expect(await screen.findByRole("alert")).toHaveTextContent("indisponível neste portal");
  expect(screen.queryByRole("heading", { name: "Bloco A" })).not.toBeInTheDocument();
});
