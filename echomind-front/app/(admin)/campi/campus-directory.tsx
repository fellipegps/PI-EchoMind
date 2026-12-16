import { useRef } from "react";
import { Building2, ChevronRight, MapPin, Pencil, QrCode, Search, SearchX, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { Building, IndoorSpace, Landmark } from "@/lib/geocampus-api";
import { anapolisDestinations, normalizePlaceText } from "../../(public)/components/campus-guide/places";
import styles from "./campi.module.css";

const anapolisLabels = new Map(anapolisDestinations.map(({ id, shortName }) => [id, shortName]));

type DirectoryProps = {
  modelKey: string | null;
  search: string;
  onSearch: (value: string) => void;
  buildings: Building[];
  roomsByBuilding: Map<string, IndoorSpace[]>;
  landmarks: Landmark[];
  onLocate: (place: Building | Landmark) => void;
  onManage: (id: string) => void;
  onEdit: (point: Landmark) => void;
  onDelete: (point: Landmark, trigger: HTMLButtonElement) => void;
};

function MapShortcut({ place, code, summary, onLocate }: {
  place: Building | Landmark;
  code?: string;
  summary: string;
  onLocate: DirectoryProps["onLocate"];
}) {
  const Icon = "entrance_lat" in place ? Building2 : MapPin;
  const label = "Localizar " + place.name + " no mapa";
  return (
    <button type="button" className={styles.shortcut} title={label} onClick={() => onLocate(place)}>
      {code && code.length <= 3
        ? <span aria-hidden="true" className={styles.blockCode}>{code}</span>
        : <Icon aria-hidden="true" />}
      <span>
        <span className="sr-only">Localizar </span>{place.name}<span className="sr-only"> no mapa</span>
        {summary && <small>{summary}</small>}
        {!place.active && <small className={styles.hiddenStatus}>Oculto</small>}
      </span>
    </button>
  );
}

export function CampusDirectory({
  modelKey, search, onSearch, buildings, roomsByBuilding, landmarks, onLocate, onManage, onEdit, onDelete,
}: DirectoryProps) {
  const searchInput = useRef<HTMLInputElement>(null);
  const query = normalizePlaceText(search);
  const matches = (item: { name: string }) => normalizePlaceText(item.name).includes(query);
  const points = landmarks.filter(matches);
  const blocks = buildings.flatMap((building) => {
    const code = modelKey === "anapolis" && building.model_destination_id
      ? anapolisLabels.get(building.model_destination_id) : undefined;
    const rooms = roomsByBuilding.get(building.id) ?? [];
    const matchingRooms = query ? rooms.filter(matches) : [];
    if (!matchingRooms.length && !matches(building) && (!code || !normalizePlaceText(code).includes(query))) return [];
    const count = rooms.length === 1 ? "1 local interno" : rooms.length + " locais internos";
    const summary = matchingRooms.length ? matchingRooms.map((room) => room.name).join(" · ") : count;
    return [{ building, code, summary: rooms.length ? summary : "" }];
  });
  const empty = !blocks.length && !points.length;

  return (
    <section aria-label="Diretório do campus" className={styles.directory}>
      <div className={styles.search}>
        <Search aria-hidden="true" />
        <Input ref={searchInput} type="search" aria-label="Buscar blocos, locais e pontos" placeholder="Buscar blocos, locais e pontos"
          value={search} onChange={(event) => onSearch(event.target.value)} />
      </div>
      <div className={styles.results}>
        {empty && <div className={styles.empty} role="status">
          <SearchX aria-hidden="true" />
          {query ? <>Nenhum resultado para “{search.trim()}”.
            <Button type="button" variant="link" onClick={() => {
              onSearch("");
              searchInput.current?.focus();
            }}>Limpar busca</Button></>
            : "Nenhum local cadastrado neste campus."}
        </div>}
        {points.length > 0 && <section>
          <h2>Pontos de referência</h2>
          <ul>
            {points.map((point) => (
              <li key={point.id} className={styles.row}>
                <MapShortcut place={point} onLocate={onLocate}
                  summary={point.photos.length === 1 ? "1 foto" : point.photos.length + " fotos"} />
                <Button type="button" variant="ghost" size="icon-sm" title="Fotos e QR Code"
                  aria-label={"Fotos e QR Code de " + point.name} onClick={() => onManage("landmark:" + point.id)}>
                  <QrCode aria-hidden="true" />
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" title="Editar ponto"
                  aria-label={"Editar " + point.name} onClick={() => onEdit(point)}>
                  <Pencil aria-hidden="true" />
                </Button>
                <Button type="button" variant="ghost" size="icon-sm" title="Excluir ponto" className="text-destructive"
                  aria-label={"Excluir " + point.name} onClick={(event) => onDelete(point, event.currentTarget)}>
                  <Trash2 aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        </section>}
        {blocks.length > 0 && <section>
          <h2>Blocos</h2>
          <ul>
            {blocks.map(({ building, code, summary }) => (
              <li key={building.id} className={styles.row}>
                <MapShortcut place={building} code={code} onLocate={onLocate} summary={summary} />
                <Button type="button" variant="ghost" size="sm" aria-label={"Abrir ficha de " + building.name}
                  onClick={() => onManage("building:" + building.id)}>
                  Ficha <ChevronRight aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ul>
        </section>}
      </div>
    </section>
  );
}
