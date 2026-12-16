import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  campuses: { list: vi.fn(), prepareModel: vi.fn() },
  buildings: { list: vi.fn(), rename: vi.fn(), updateAccess: vi.fn() },
  spaces: { list: vi.fn(), update: vi.fn(), create: vi.fn() },
  landmarks: { list: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/lib/geocampus-api", () => ({ geoCampusApi: api, publicPlaceHref: () => "/ficha" }));
vi.mock("@/lib/api", () => ({ configApi: { get: vi.fn().mockResolvedValue({ public_slug: "universidade" }) } }));
vi.mock("./place-media-manager", () => ({
  PlaceMediaManager: () => <div>Gerenciador de fotos</div>,
  PhotoPreview: ({ photo }: { photo: { caption: string } }) => <div role="img" aria-label={photo.caption} />,
}));
vi.mock("./place-qr-code", () => ({
  PlaceQrCode: ({ publicSlug, publicCode, onOpen }: { publicSlug: string; publicCode: string; onOpen: () => void }) =>
    <button type="button" onClick={onOpen}>{publicSlug}/{publicCode}</button>,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("./geo-campus-map", () => ({
  GeoCampusMap: ({ onPickPoint }: { onPickPoint?: (point: { lat: number; lng: number }) => void }) =>
    <button type="button" onClick={() => onPickPoint?.({ lat: -16.3281234, lng: -48.9534567 })}>Marcar ponto no mapa</button>,
}));
vi.mock("../../(public)/components/campus-guide-view", () => ({
  CampusGuideView: ({ onSelectPlace, focusRequest, places }: {
    onSelectPlace: (selection: { id: string; close: () => void } | null) => void;
    focusRequest: { id: string } | null;
    places: unknown[];
  }) => (
    <button type="button" data-location={focusRequest?.id} data-pins={places.length}
      onClick={() => onSelectPlace({ id: "building:bloco-a", close: () => onSelectPlace(null) })}>Maquete e satélite</button>
  ),
}));

import { GeoCampusManager } from "./geo-campus-manager";
import { toast } from "sonner";

const campus = { id: "campus-1", name: "Campus Central", description: null, center_lat: -16.328, center_lng: -48.953, zoom: 17, active: true };
const landmark = { id: "ref-1", campus_id: campus.id, name: "Praça central", description: null,
  lat: -16.3281234, lng: -48.9534567, active: true, photos: [], public_code: "public-praca" };

const block = { id: "bloco-a", campus_id: campus.id, name: "Bloco A", category: "bloco", model_destination_id: "bloco-a",
  public_code: "bloco-a", photos: [], active: true, entrance_lng: 0, entrance_lat: 0, description: null };
const space = { id: "lab", campus_id: campus.id, building_id: block.id, public_code: "lab", name: "Laboratório",
  kind: "laboratório", floor: "Piso 1", description: "Descrição anterior", active: true, photos: [] };

beforeEach(() => {
  vi.clearAllMocks();
  for (const group of Object.values(api)) {
    for (const mock of Object.values(group)) mock.mockReset();
  }
  api.campuses.list.mockResolvedValue([campus]);
  api.buildings.list.mockResolvedValue([]);
  api.spaces.list.mockResolvedValue([]);
  api.landmarks.list.mockResolvedValue([landmark]);
});

describe("Gestão de referências do campus", () => {
  it("prepara a maquete e abre a edição do bloco selecionado, com suas fotos e locais internos", async () => {
    const user = userEvent.setup();
    api.campuses.list.mockResolvedValue([{ ...campus, model_key: "anapolis" }]);
    api.campuses.prepareModel.mockResolvedValue(undefined);
    api.buildings.list.mockResolvedValueOnce([block]).mockResolvedValue([{ ...block, name: "Bloco de Saúde" }]);
    api.spaces.list.mockResolvedValue([space]);
    api.buildings.rename.mockResolvedValue(undefined);
    api.spaces.update.mockResolvedValue(undefined);
    render(<GeoCampusManager />);
    await user.click(await screen.findByRole("button", { name: "Maquete e satélite" }));
    await user.click(screen.getByRole("button", { name: "Editar neste painel" }));
    expect(api.campuses.prepareModel).toHaveBeenCalledWith(campus.id);
    expect(screen.getByText("Gerenciador de fotos")).toBeVisible();
    const name = screen.getByLabelText("Nome do bloco");
    await user.clear(name);
    await user.type(name, "Bloco de Saúde");
    await user.click(screen.getByRole("button", { name: "Salvar nome do bloco" }));
    expect(api.buildings.rename).toHaveBeenCalledWith(campus.id, block.id, "Bloco de Saúde");
    await user.click(screen.getByRole("button", { name: "Editar Laboratório" }));
    const description = screen.getByLabelText("Descrição do local interno");
    await user.clear(description);
    await user.type(description, "Descrição atualizada");
    await user.click(screen.getByRole("button", { name: "Salvar local interno" }));
    expect(api.spaces.update).toHaveBeenCalledWith(campus.id, space.id, expect.objectContaining({ description: "Descrição atualizada" }));
  });
  it("edita a referência de acesso da ficha da maquete e volta ao texto da maquete com os campos vazios", async () => {
    const user = userEvent.setup();
    const block = { id: "bloco-a", campus_id: campus.id, name: "Bloco A", category: "bloco", model_destination_id: "bloco-a",
      public_code: "bloco-a", photos: [], active: true, entrance_lng: 0, entrance_lat: 0, description: null,
      access_status: null, access_description: null };
    api.campuses.list.mockResolvedValue([{ ...campus, model_key: "anapolis" }]);
    api.campuses.prepareModel.mockResolvedValue(undefined);
    api.buildings.list.mockResolvedValue([block]);
    api.buildings.updateAccess.mockResolvedValue(undefined);
    render(<GeoCampusManager />);
    await user.click(await screen.findByRole("button", { name: "Abrir ficha de Bloco A" }));
    const status = screen.getByLabelText("Status da entrada");
    expect(within(status).getByRole("option", { name: /Usar o da maquete/ })).toBeInTheDocument();
    await user.selectOptions(status, "confirmed");
    await user.type(screen.getByLabelText("Como chegar à entrada"), "  Porta lateral, ao lado da rampa.  ");
    await user.click(screen.getByRole("button", { name: "Salvar referência de acesso" }));
    expect(api.buildings.updateAccess).toHaveBeenCalledWith(campus.id, block.id,
      { access_status: "confirmed", access_description: "Porta lateral, ao lado da rampa." });
    await user.selectOptions(status, "");
    await user.clear(screen.getByLabelText("Como chegar à entrada"));
    await user.click(screen.getByRole("button", { name: "Salvar referência de acesso" }));
    expect(api.buildings.updateAccess).toHaveBeenLastCalledWith(campus.id, block.id, { access_status: null, access_description: null });
  });

  it("consulta laboratórios e o bloco sem trocar de página nem substituir a edição em andamento", async () => {
    const user = userEvent.setup();
    const library = { ...block, id: "biblioteca", name: "Biblioteca Central" };
    const photos = [{ id: "1", caption: "Fachada" }, { id: "2", caption: "Entrada" }];
    api.campuses.list.mockResolvedValue([{ ...campus, model_key: "anapolis" }]);
    api.buildings.list.mockResolvedValue([library, { ...block, photos }]);
    api.spaces.list.mockResolvedValue([space]);
    render(<GeoCampusManager />);
    await user.click(await screen.findByRole("button", { name: "Abrir ficha de Biblioteca Central" }));
    const input = screen.getByLabelText("Nome do bloco");
    await user.type(input, " em edição");
    await user.click(screen.getByRole("button", { name: "Maquete e satélite" }));
    const panel = within(screen.getByRole("region", { name: "Resumo de Bloco A" }));
    expect(panel.getByRole("button", { name: "Fechar resumo" })).toHaveFocus();
    expect(panel.getByRole("img", { name: "Fachada" })).toBeVisible();
    await user.click(panel.getByRole("button", { name: "Próxima foto" }));
    expect(panel.getByRole("img", { name: "Entrada" })).toBeVisible();
    expect(panel.queryByRole("link")).not.toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: /Laboratório/ }));
    const room = screen.getByRole("region", { name: "Ficha completa de Laboratório" });
    expect(input.compareDocumentPosition(room) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(room).getByRole("heading", { name: space.name })).toHaveFocus();
    expect(room).toHaveTextContent(space.floor);
    expect(room).toHaveTextContent(space.description);
    expect(room).toHaveTextContent("Nenhuma foto registrada");
    await user.click(within(room).getByRole("button", { name: /Bloco A/ }));
    const sheet = within(screen.getByRole("region", { name: "Ficha completa de Bloco A" }));
    expect(sheet.getByRole("img", { name: "Fachada" })).toBeVisible();
    await user.click(sheet.getByRole("button", { name: /Laboratório/ }));
    expect(sheet.getByRole("button", { name: /Laboratório/ })).toHaveAttribute("aria-expanded", "true");
    expect(sheet.getByText(space.description)).toBeVisible();
    expect(sheet.getByText("Nenhuma foto registrada")).toBeVisible();
    await user.click(sheet.getByRole("button", { name: /Bloco A/ }));
    expect(sheet.getByRole("img", { name: "Fachada" })).toBeVisible();
    await user.click(panel.getByRole("button", { name: "Abrir ficha completa" }));
    expect(screen.queryByRole("region", { name: "Ficha completa de Laboratório" })).not.toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Ficha completa de Bloco A" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Fechar ficha e voltar ao mapa" }));
    expect(screen.queryByRole("region", { name: /Ficha completa de/ })).not.toBeInTheDocument();
    await user.click(panel.getByRole("button", { name: "Fechar resumo" }));
    expect(screen.queryByRole("region", { name: "Resumo de Bloco A" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Nome do bloco")).toHaveValue("Biblioteca Central em edição");
    expect(api.buildings.rename).not.toHaveBeenCalled();
  });

  it("abre pontos e blocos sem maquete na própria página e limpa a consulta ao mudar de campus", async () => {
    const user = userEvent.setup();
    api.campuses.list.mockResolvedValue([campus, { ...campus, id: "norte", name: "Campus Norte" }]);
    api.buildings.list.mockResolvedValueOnce([{ ...block, id: "novo", active: false }]).mockResolvedValue([]);
    api.landmarks.list.mockResolvedValueOnce([landmark]).mockResolvedValue([]);
    render(<GeoCampusManager />);
    await user.click(await screen.findByRole("button", { name: /Localizar Bloco A no mapa/ }));
    await user.click(screen.getByRole("button", { name: "Abrir ficha completa" }));
    const sheet = screen.getByRole("region", { name: "Ficha completa de Bloco A" });
    expect(sheet).toHaveTextContent("Oculto no guia");
    expect(sheet).toHaveTextContent("Nenhum local interno cadastrado");
    await user.click(screen.getByRole("button", { name: /Localizar Praça central no mapa/ }));
    await user.click(screen.getByRole("button", { name: "Abrir ficha completa" }));
    expect(screen.getByRole("region", { name: "Ficha completa de Praça central" })).toBeVisible();
    expect(screen.queryByLabelText("Nome do bloco")).not.toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Campus"), "norte");
    expect(screen.queryByRole("region", { name: /Ficha completa de|Resumo de Praça/ })).not.toBeInTheDocument();
    expect(await screen.findByText("Nenhum local cadastrado neste campus.")).toBeVisible();
  });

  it("localiza blocos por sala e pontos sem acentos, sem filtrar os marcadores do mapa", async () => {
    const user = userEvent.setup();
    api.campuses.list.mockResolvedValue([{ ...campus, model_key: "anapolis" }]);
    api.buildings.list.mockResolvedValue([block]);
    api.spaces.list.mockResolvedValue([space]);
    render(<GeoCampusManager />);

    const map = await screen.findByRole("button", { name: "Maquete e satélite" });
    const search = screen.getByRole("searchbox");
    expect(screen.getByRole("list", { name: "Resumo do campus" })).toHaveTextContent("1 local interno");
    await user.type(search, "laboratorio");
    expect(screen.queryByText(landmark.name)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Localizar Bloco A no mapa/ }));
    expect(map).toHaveAttribute("data-pins", "2");
    expect(map).toHaveAttribute("data-location", "building:bloco-a");

    await user.clear(search);
    await user.type(search, "praca");
    await user.click(screen.getByRole("button", { name: /Localizar Praça central no mapa/ }));
    expect(map).toHaveAttribute("data-location", "landmark:ref-1");
    await user.type(search, " inexistente");
    await user.click(screen.getByRole("button", { name: "Limpar busca" }));
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(screen.getByText(block.name)).toBeVisible();
    expect(api.buildings.list).toHaveBeenCalledTimes(1);
  });

  it("busca pela sigla exibida na maquete e preserva a seleção ao cancelar a edição", async () => {
    const user = userEvent.setup();
    api.campuses.list.mockResolvedValue([{ ...campus, model_key: "anapolis" }]);
    api.buildings.list.mockResolvedValue([{ ...block, name: "Biblioteca Central", model_destination_id: "bloco-b1" }]);
    render(<GeoCampusManager />);

    const search = await screen.findByRole("searchbox");
    const map = screen.getByRole("button", { name: "Maquete e satélite" });
    await user.type(search, "b1");
    expect(screen.getByText("B1")).toBeVisible();
    expect(screen.getByText("Biblioteca Central")).toBeVisible();
    expect(screen.queryByText(landmark.name)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Novo ponto" }));
    expect(map).not.toBeVisible();
    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    expect(map).toBeVisible();
    expect(search).toHaveValue("b1");
    expect(screen.getByRole("button", { name: "Novo ponto" })).toHaveFocus();
  });

  it("abre as fichas pelo diretório e mantém a busca ao voltar ao mapa", async () => {
    const user = userEvent.setup();
    api.buildings.list.mockResolvedValue([block]);
    api.spaces.list.mockResolvedValue([space]);
    render(<GeoCampusManager />);

    const search = await screen.findByRole("searchbox");
    await user.type(search, "bloco");
    await user.click(screen.getByRole("button", { name: "Abrir ficha de Bloco A" }));
    expect(screen.getByRole("heading", { name: "Bloco A" })).toHaveFocus();
    expect(screen.getByText("universidade/bloco-a")).toBeVisible();
    const trigger = screen.getByRole("button", { name: "Fotos e QR Code de Laboratório" });
    await user.click(trigger);
    expect(screen.getByRole("heading", { name: "Fotos e QR Code de Laboratório" })).toHaveFocus();
    expect(screen.getByText("universidade/lab")).toBeVisible();
    await user.click(screen.getByText("universidade/lab"));
    expect(screen.getByRole("region", { name: "Ficha completa de Laboratório" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Fechar ficha e voltar ao mapa" }));
    await user.click(screen.getByRole("button", { name: "Fechar fotos do local interno" }));
    expect(trigger).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Voltar ao mapa" }));
    expect(screen.queryByLabelText("Nome do bloco")).not.toBeInTheDocument();
    expect(search).toHaveValue("bloco");
  });

  it("limpa seleção e filtro ao trocar de campus", async () => {
    const user = userEvent.setup();
    api.campuses.list.mockResolvedValue([
      { ...campus, model_key: "anapolis" }, { ...campus, id: "norte", name: "Campus Norte", model_key: "norte" },
    ]);
    api.landmarks.list.mockResolvedValueOnce([landmark]).mockResolvedValue([]);
    render(<GeoCampusManager />);
    await user.type(await screen.findByRole("searchbox"), "praca");
    await user.click(screen.getByRole("button", { name: /Localizar Praça central no mapa/ }));
    await user.selectOptions(screen.getByLabelText("Campus"), "norte");
    expect(await screen.findByRole("searchbox")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Maquete e satélite" })).not.toHaveAttribute("data-location");
    expect(screen.getByText("Nenhum local cadastrado neste campus.")).toBeVisible();
  });

  it("permite cadastrar apenas pontos e abre fotos e QR Code após salvar", async () => {
    const user = userEvent.setup();
    const garden = { ...landmark, id: "ref-2", name: "Jardim", public_code: "public-jardim" };
    api.landmarks.create.mockResolvedValue(garden);
    api.landmarks.list.mockResolvedValueOnce([landmark]).mockResolvedValue([landmark, garden]);
    render(<GeoCampusManager />);
    await screen.findByLabelText("Campus");
    expect(screen.queryByRole("link", { name: "Falar com a equipe EchoMind" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /novo campus|novo prédio|novo espaço/i })).not.toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Novo ponto" }));
    await user.type(screen.getByLabelText("Nome"), "Jardim");
    await user.click(screen.getByRole("button", { name: "Marcar ponto no mapa" }));
    await user.click(screen.getByRole("button", { name: "Salvar ponto" }));
    await waitFor(() => expect(api.landmarks.create).toHaveBeenCalledWith(campus.id, {
      name: "Jardim", description: null, lat: landmark.lat, lng: landmark.lng, active: true,
    }));
    expect(await screen.findByText("universidade/public-jardim")).toBeInTheDocument();
    expect(screen.getByText("Gerenciador de fotos")).toBeInTheDocument();
  });

  it("orienta o contato com a equipe quando o portal ainda não tem campus publicado", async () => {
    api.campuses.list.mockResolvedValue([]);
    render(<GeoCampusManager />);
    expect(await screen.findByText(/Nenhum campus publicado/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Novo ponto" })).not.toBeInTheDocument();
    expect(api.landmarks.list).not.toHaveBeenCalled();
  });

  it("preserva o formulário após erro e permite ocultar um ponto", async () => {
    const user = userEvent.setup();
    api.landmarks.update.mockRejectedValueOnce(new Error("Falha sintética"));
    api.landmarks.update.mockResolvedValueOnce({ ...landmark, active: false });
    api.landmarks.list.mockResolvedValueOnce([landmark]).mockResolvedValue([{ ...landmark, active: false }]);
    render(<GeoCampusManager />);
    await user.click(await screen.findByRole("button", { name: "Editar Praça central" }));
    await user.click(screen.getByRole("checkbox", { name: "Visível no mapa público" }));
    await user.click(screen.getByRole("button", { name: "Salvar ponto" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Falha sintética"));
    expect(screen.getByLabelText("Latitude")).toHaveValue(landmark.lat);
    await user.click(screen.getByRole("button", { name: "Salvar ponto" }));
    expect(await screen.findByText("Oculto")).toBeInTheDocument();
    expect(api.landmarks.update).toHaveBeenLastCalledWith(campus.id, landmark.id, expect.objectContaining({ active: false }));
  });

  it("ignora resposta atrasada de outro campus", async () => {
    let resolveOld!: (value: typeof landmark[]) => void;
    const pending = new Promise<typeof landmark[]>((resolve) => { resolveOld = resolve; });
    const north = { ...landmark, id: "north-1", campus_id: "campus-2", name: "Jardim Norte" };
    api.campuses.list.mockResolvedValue([campus, { ...campus, id: north.campus_id, name: "Campus Norte" }]);
    api.landmarks.list.mockImplementation((id: string) => id === campus.id ? pending : Promise.resolve([north]));
    const user = userEvent.setup();
    render(<GeoCampusManager />);
    await user.selectOptions(await screen.findByLabelText("Campus"), north.campus_id);
    expect(await screen.findByText(north.name)).toBeInTheDocument();
    await act(async () => resolveOld([landmark]));
    expect(screen.queryByText(landmark.name)).not.toBeInTheDocument();
  });

  it("pede confirmação antes de excluir o ponto", async () => {
    const user = userEvent.setup();
    api.landmarks.delete.mockResolvedValue(undefined);
    api.landmarks.list.mockResolvedValueOnce([landmark]).mockResolvedValue([]);
    render(<GeoCampusManager />);
    const trigger = await screen.findByRole("button", { name: "Excluir Praça central" });
    await user.click(trigger);
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancelar" }));
    expect(api.landmarks.delete).not.toHaveBeenCalled();
    await user.click(trigger);
    await user.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Excluir" }));
    await waitFor(() => expect(api.landmarks.delete).toHaveBeenCalledWith(campus.id, landmark.id));
    expect(screen.queryByText("Praça central")).not.toBeInTheDocument();
  });
});
