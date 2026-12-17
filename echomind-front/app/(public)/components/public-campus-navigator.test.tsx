import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlaceType, PublicGeoCampus } from "@/lib/geocampus-api";

const mocks = vi.hoisted(() => ({ publicMap: vi.fn(), push: vi.fn(), mobile: vi.fn() }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: mocks.mobile }));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock("@/lib/geocampus-api", async (original) => ({
  ...await original<typeof import("@/lib/geocampus-api")>(),
  geoCampusApi: { publicMap: mocks.publicMap },
}));
vi.mock("./campus-map-view", () => ({
  CampusMapView: ({ onOpenPlace }: { onOpenPlace: (type: PlaceType, code: string) => void }) => (
    <button type="button" onClick={() => onOpenPlace("building", "block-code")}>Abrir bloco pelo mapa</button>
  ),
}));
vi.mock("./campus-guide-view", () => ({
  CampusGuideView: ({ placeLinks }: { placeLinks: Record<string, string> }) => (
    <section aria-label="Maquete de Anápolis">
      {placeLinks["bloco-a"] && <a href={placeLinks["bloco-a"]}>Ficha da maquete</a>}
    </section>
  ),
}));
import { PublicCampusNavigator } from "./public-campus-navigator";

const campusData: PublicGeoCampus = {
  campuses: [
    { id: "c1", name: "Campus Centro", description: null, center_lat: 0, center_lng: 0, zoom: 17, active: true },
    { id: "c2", name: "Campus Norte", description: null, center_lat: 1, center_lng: 1, zoom: 17, active: true },
  ],
  buildings: [
    { id: "b1", campus_id: "c1", public_code: "block-code", name: "Bloco A", description: "Ensino e pesquisa", category: "ensino", entrance_lat: 0, entrance_lng: 0, active: true, photos: [] },
    { id: "b2", campus_id: "c2", public_code: "north-code", name: "Bloco Norte", description: null, category: "ensino", entrance_lat: 1, entrance_lng: 1, active: true, photos: [] },
    { id: "hidden", campus_id: "c1", public_code: "hidden-code", name: "Bloco inativo", description: null, category: "ensino", entrance_lat: 0, entrance_lng: 0, active: false, photos: [] },
  ],
  spaces: [
    { id: "lab", campus_id: "c1", public_code: "lab-code", building_id: "b1", name: "Laboratório de Química", kind: "laboratório", floor: "1º andar", description: null, active: true, photos: [] },
    { id: "hidden-lab", campus_id: "c1", public_code: "hidden-lab-code", building_id: "hidden", name: "Sala oculta", kind: "sala", floor: null, description: null, active: true, photos: [] },
  ],
  landmarks: [{ id: "ref", campus_id: "c1", public_code: "ref-code", name: "Praça central", description: "Junto ao jardim", lat: 0, lng: 0, active: true, photos: [] }],
};

describe("Guia visual público", () => {
  let directoryTarget: HTMLElement;
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.mobile.mockReturnValue(false);
    mocks.publicMap.mockResolvedValue(campusData);
    directoryTarget = document.createElement("div");
    document.body.append(directoryTarget);
  });
  afterEach(() => directoryTarget.remove());

  it("usa a mesma ficha para o mapa e o diretório de Anápolis e troca de campus", async () => {
    const user = userEvent.setup();
    const anapolis = { ...campusData.campuses[0], name: "Campus Anápolis", center_lat: -16.294, center_lng: -48.944, model_key: "anapolis" };
    mocks.publicMap.mockResolvedValue({ ...campusData, campuses: [campusData.campuses[1], anapolis] });

    render(<PublicCampusNavigator directoryTarget={directoryTarget} publicSlug="portal-antigo" />);

    const map = await screen.findByRole("region", { name: "Maquete de Anápolis" });
    const directory = screen.getByRole("complementary", { name: "Destinos do campus" });
    expect(directory).not.toContainElement(map);
    expect(within(directory).getByRole("searchbox", { name: "Buscar no campus" })).toBeVisible();
    const href = "/p/portal-antigo/locais/mapa/bloco-a";
    expect(screen.getByRole("link", { name: "Ficha da maquete" })).toHaveAttribute("href", href);
    expect(screen.getByRole("link", { name: "Ver ficha de Bloco A" })).toHaveAttribute("href", href);
    expect(screen.getByRole("link", { name: "Ver ficha de Bloco J" })).toHaveAttribute("href", "/p/portal-antigo/locais/mapa/bloco-g");
    await user.type(screen.getByRole("searchbox", { name: "Buscar no campus" }), "quimica");
    expect(screen.getByRole("link", { name: "Laboratório de Química · 1º andar" }))
      .toHaveAttribute("href", "/p/portal-antigo/locais/space/lab-code");
    await user.selectOptions(screen.getByLabelText("Campus"), "c2");
    expect(screen.queryByRole("region", { name: "Maquete de Anápolis" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Abrir bloco pelo mapa" })).toBeInTheDocument();
  });

  it("exibe os quinze destinos do campus legado e pesquisa pelo número do laboratório", async () => {
    const anapolis = { ...campusData.campuses[0], center_lat: -16.294, center_lng: -48.944, model_key: "anapolis" };
    mocks.publicMap.mockResolvedValue({ campuses: [anapolis], buildings: [], spaces: [], landmarks: [] });
    const user = userEvent.setup();
    render(<PublicCampusNavigator directoryTarget={directoryTarget} publicSlug="unievangelica" />);

    await screen.findByText("15 destinos");
    expect(screen.getByText("Campus Centro")).toBeVisible();
    expect(screen.getAllByRole("link", { name: /^Ver ficha de / })).toHaveLength(15);
    await user.type(screen.getByRole("searchbox", { name: "Buscar no campus" }), "laboratorio 12");
    expect(screen.getByText("1 destino")).toBeVisible();
    expect(screen.getAllByRole("link", { name: /^Ver ficha de / })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Ver ficha de Bloco A" })).toBeVisible();
  });

  it("no celular inicia no Bloco A e acompanha a busca sem abrir uma ficha", async () => {
    mocks.mobile.mockReturnValue(true);
    const campus = { ...campusData.campuses[0], model_key: "anapolis" };
    const data = { campuses: [campus], buildings: [], spaces: [], landmarks: [] };
    render(<PublicCampusNavigator directoryTarget={directoryTarget} publicSlug="portal" map={{ slug: "portal", data }} />);
    expect(screen.getByRole("button", { name: "Bloco A" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/Laboratório 12/)).toBeVisible();
    const input = screen.getByRole("searchbox", { name: "Buscar no campus" });
    await userEvent.type(input, "B1");
    expect(screen.getByRole("button", { name: "Bloco B1" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.queryByText(/Laboratório 12/)).not.toBeInTheDocument();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it("no celular escolhe o primeiro bloco disponível e usa os espaços publicados", () => {
    mocks.mobile.mockReturnValue(true);
    const data = { ...campusData, campuses: [campusData.campuses[0]],
      buildings: [{ ...campusData.buildings[0], name: "Bloco Norte" }] };
    render(<PublicCampusNavigator directoryTarget={directoryTarget} publicSlug="portal" map={{ slug: "portal", data }} />);
    expect(screen.getByRole("button", { name: "Bloco Norte" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("link", { name: /Laboratório de Química/ })).toHaveAttribute("href", "/p/portal/locais/space/lab-code");
  });

  it("não mostra a maquete de Anápolis sem model_key, mesmo com nome e coordenadas da UniEVANGÉLICA", async () => {
    const campus = { ...campusData.campuses[0], name: "Campus Anápolis", center_lat: -16.294, center_lng: -48.944 };
    mocks.publicMap.mockResolvedValue({ ...campusData, campuses: [campus] });

    render(<PublicCampusNavigator directoryTarget={directoryTarget} publicSlug="unievangelica-anapolis" />);

    expect(await screen.findByRole("button", { name: "Abrir bloco pelo mapa" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Maquete de Anápolis" })).not.toBeInTheDocument();
    expect(screen.getByText("Campus Anápolis")).toBeVisible();
  });

  it("usa o mapa já carregado pelo portal sem consultar de novo", async () => {
    render(<PublicCampusNavigator directoryTarget={directoryTarget} publicSlug="universidade"
      map={{ slug: "universidade", data: campusData }} />);

    expect(await screen.findByText("Reconheça os locais do campus")).toBeInTheDocument();
    expect(mocks.publicMap).not.toHaveBeenCalled();
  });

  it("abre a mesma ficha estável pelo mapa e pela lista e encontra um espaço interno", async () => {
    const user = userEvent.setup();
    render(<PublicCampusNavigator directoryTarget={directoryTarget} publicSlug="universidade" />);
    expect(await screen.findByText("Reconheça os locais do campus")).toBeInTheDocument();
    const href = "/p/universidade/locais/building/block-code";
    expect(screen.getByRole("link", { name: "Ver ficha de Bloco A" })).toHaveAttribute("href", href);
    await user.click(screen.getByRole("button", { name: "Abrir bloco pelo mapa" }));
    expect(mocks.push).toHaveBeenCalledWith(href);
    expect(screen.getByRole("link", { name: "Ver ficha de Praça central" })).toHaveAttribute("href", "/p/universidade/locais/landmark/ref-code");
    await user.type(screen.getByRole("searchbox", { name: "Buscar no campus" }), "química");
    expect(screen.getByRole("link", { name: "Laboratório de Química · 1º andar" })).toHaveAttribute("href", "/p/universidade/locais/space/lab-code");
    expect(screen.queryByText("Praça central")).not.toBeInTheDocument();
  });

  it("mantém o guia sem solicitar geolocalização e separa campi e locais publicados", async () => {
    const user = userEvent.setup();
    const watchPosition = vi.fn(), getCurrentPosition = vi.fn();
    Object.defineProperty(navigator, "geolocation", { configurable: true, value: { watchPosition, getCurrentPosition } });
    render(<PublicCampusNavigator directoryTarget={directoryTarget} publicSlug="universidade" />);
    await screen.findByText("Reconheça os locais do campus");
    expect(screen.queryByText("Bloco inativo")).not.toBeInTheDocument();
    expect(screen.queryByText("Sala oculta")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /minha localização|acompanhamento/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/caminhos acessíveis|Origem cadastrada/)).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Campus"), "c2");
    expect(screen.getByRole("link", { name: "Ver ficha de Bloco Norte" })).toBeInTheDocument();
    expect(screen.queryByText("Praça central")).not.toBeInTheDocument();
    expect(watchPosition).not.toHaveBeenCalled();
    expect(getCurrentPosition).not.toHaveBeenCalled();
  });

  it("oferece os pontos de referência mesmo sem blocos e mostra busca vazia", async () => {
    mocks.publicMap.mockResolvedValue({ ...campusData, buildings: [], spaces: [] });
    const user = userEvent.setup();
    render(<PublicCampusNavigator directoryTarget={directoryTarget} publicSlug="universidade" />);
    expect(await screen.findByRole("link", { name: "Ver ficha de Praça central" })).toBeInTheDocument();
    await user.type(screen.getByRole("searchbox", { name: "Buscar no campus" }), "auditório");
    expect(screen.getByRole("status")).toHaveTextContent("Nenhum local encontrado");
  });

  it("mostra indisponibilidade, erro sanitizado e não mantém dados de outra instituição", async () => {
    const { rerender } = render(<PublicCampusNavigator directoryTarget={directoryTarget} publicSlug="universidade" />);
    await screen.findByText("Bloco A");
    let resolve: (value: PublicGeoCampus) => void = () => {};
    mocks.publicMap.mockImplementationOnce(() => new Promise<PublicGeoCampus>((done) => { resolve = done; }));
    rerender(<PublicCampusNavigator directoryTarget={directoryTarget} publicSlug="outra" />);
    expect(screen.queryByText("Bloco A")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Carregando");
    await act(async () => resolve({ campuses: [], buildings: [], spaces: [], landmarks: [] }));
    expect(await screen.findByText("Mapa do campus indisponível")).toBeInTheDocument();
    mocks.publicMap.mockRejectedValueOnce(new Error("postgres credencial interna"));
    rerender(<PublicCampusNavigator directoryTarget={directoryTarget} publicSlug="falha" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar o mapa");
    expect(screen.queryByText(/credencial/)).not.toBeInTheDocument();
  });
});
