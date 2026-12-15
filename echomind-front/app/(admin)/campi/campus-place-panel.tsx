import { useCallback, useEffect, useId, useRef, useState, type Ref } from "react";
import {
  ArrowUp, Building2, Camera, Check, ChevronDown, ChevronLeft, ChevronRight, DoorOpen, FileText,
  Layers3, MapPin, Pause, Pencil, Play, X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PublicPlace } from "@/lib/geocampus-api";
import { PhotoPreview } from "./place-media-manager";
import styles from "./campus-place-panel.module.css";

type Props = {
  data: PublicPlace;
  onPreview: (id: string) => void;
  onClose: () => void;
} & (
  | { onEdit: () => void; headingRef?: never }
  | { headingRef: Ref<HTMLHeadingElement>; onEdit?: never }
);

const icons = { building: Building2, space: DoorOpen, landmark: MapPin };

function PlaceGallery({ data }: { data: Pick<PublicPlace, "place" | "campus" | "type"> }) {
  const { place, campus, type } = data;
  const photos = place.photos;
  const frame = useRef<HTMLDivElement>(null);
  const [photoId, setPhotoId] = useState(photos[0]?.id);
  const [visited, setVisited] = useState(() => new Set<string>());
  const [paused, setPaused] = useState(() =>
    typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches));
  const [hovered, setHovered] = useState(false);
  const [visible, setVisible] = useState(typeof IntersectionObserver === "undefined");
  const index = Math.max(0, photos.findIndex((item) => item.id === photoId));
  const photo = photos[index];
  const multiple = photos.length > 1;

  const move = useCallback((step: number) => {
    if (!photo) return;
    setVisited((previous) => previous.has(photo.id) ? previous : new Set(previous).add(photo.id));
    setPhotoId(photos[(index + step + photos.length) % photos.length].id);
  }, [index, photo, photos]);

  useEffect(() => {
    if (!frame.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!multiple || paused || hovered || !visible) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) move(1);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [multiple, paused, hovered, visible, move]);

  return <section className={styles.gallery} aria-label="Fotos de referência">
    <h3><Camera aria-hidden="true" />Fotos de referência<span className="sr-only"> de {place.name}</span></h3>
    <figure>
      <div ref={frame} className={styles.frame}
        onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}
        onKeyDown={(event) => {
          if (!multiple || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
          event.preventDefault();
          move(event.key === "ArrowLeft" ? -1 : 1);
        }}>
        {!photo && <p className={styles.noPhoto}>Nenhuma foto registrada</p>}
        {/* Reutiliza as prévias já carregadas até a troca de local. */}
        {photos.map((item) => (item.id === photo.id || visited.has(item.id)) &&
          <div key={item.id} className={styles.slide} hidden={item.id !== photo.id}>
            <PhotoPreview campusId={campus.id} placeType={type} placeId={place.id}
              placeName={place.name} photo={item} className={styles.photo} />
          </div>)}
        {multiple && <>
          <button type="button" className={styles.previous} aria-label="Foto anterior" onClick={() => move(-1)}>
            <ChevronLeft aria-hidden="true" />
          </button>
          <button type="button" className={styles.next} aria-label="Próxima foto" onClick={() => move(1)}>
            <ChevronRight aria-hidden="true" />
          </button>
          <button type="button" className={styles.playback} aria-label={paused ? "Iniciar carrossel" : "Pausar carrossel"}
            onClick={() => setPaused(!paused)}>
            {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
            {index + 1} / {photos.length}
          </button>
        </>}
      </div>
      {photo?.caption && <figcaption>{photo.caption}</figcaption>}
    </figure>
  </section>;
}

function BuildingSheet({ data }: { data: PublicPlace }) {
  const { place, campus, spaces = [] } = data;
  const [openId, setOpenId] = useState<string | null>(null);
  const room = spaces.find((item) => item.id === openId);
  const prefix = useId();
  const gallery = room ? { campus, type: "space" as const, place: room } : data;

  return <>
    <div className={styles.info}>
      <section>
        <h3><Building2 aria-hidden="true" />Visão geral</h3>
        <button type="button" className={`${styles.item} ${styles.block}`} aria-pressed={!room}
          onClick={() => setOpenId(null)}>
          <span>
            <strong>{place.name}</strong>
            {place.description && <small>{place.description}</small>}
          </span>
          {!room ? <Check aria-hidden="true" /> : <Camera aria-hidden="true" />}
        </button>
      </section>
      <section className={styles.internal}>
        <h3><DoorOpen aria-hidden="true" />Locais internos <span>{spaces.length}</span></h3>
        {spaces.length ? <ul className={styles.rooms}>
          {spaces.map((item) => {
            const expanded = item.id === room?.id;
            const id = prefix + "-" + item.id;
            return <li key={item.id} className={styles.room}>
              <button type="button" className={styles.item} aria-expanded={expanded} aria-controls={id}
                onClick={() => setOpenId(expanded ? null : item.id)}>
                <span>
                  <strong>{item.name}</strong>
                  {!item.active && <small>Oculto no guia</small>}
                </span>
                {item.floor && <span className={styles.level}>{item.floor}</span>}
                <ChevronDown className={styles.chevron} aria-hidden="true" />
              </button>
              <div id={id} className={styles.details} aria-hidden={!expanded}>
                <div>
                  <p>{item.description || item.kind || "Sem descrição cadastrada."}</p>
                </div>
              </div>
            </li>;
          })}
        </ul> : <p className={styles.empty}>Nenhum local interno cadastrado.</p>}
      </section>
    </div>
    <PlaceGallery key={gallery.type + ":" + gallery.place.id} data={gallery} />
  </>;
}

function PlaceInfo({ data, onPreview }: Pick<Props, "data" | "onPreview">) {
  const { place, type, building, spaces = [] } = data;
  return <div className={styles.info}>
    {building && <button type="button" className={styles.item} onClick={() => onPreview("building:" + building.id)}>
      <Building2 aria-hidden="true" />
      <span><small>Bloco</small><strong>{building.name}</strong></span>
      <ChevronRight aria-hidden="true" />
    </button>}
    {"floor" in place && place.floor && <p className={styles.floor}><Layers3 aria-hidden="true" />{place.floor}</p>}
    {place.description && <p className={styles.description}>{place.description}</p>}
    {type === "building" && <section>
      <h3><DoorOpen aria-hidden="true" />Locais internos <span>{spaces.length}</span></h3>
      {spaces.length ? <ul className={styles.rooms}>
        {spaces.map((room) => <li key={room.id}>
          <button type="button" className={styles.item} onClick={() => onPreview("space:" + room.id)}>
            <span>
              <strong>{room.name}</strong>
              {room.description && <small>{room.description}</small>}
              {!room.active && <small>Oculto no guia</small>}
            </span>
            {room.floor && <span className={styles.level}>{room.floor}</span>}
            <ChevronRight aria-hidden="true" />
          </button>
        </li>)}
      </ul> : <p className={styles.empty}>Nenhum local interno cadastrado.</p>}
    </section>}
  </div>;
}

export function CampusPlacePanel({ data, headingRef, onEdit, onPreview, onClose }: Props) {
  const { campus, type, place, building } = data;
  const Icon = icons[type];
  const closeButton = useRef<HTMLButtonElement>(null);
  const category = "category" in place ? place.category : "kind" in place ? place.kind : "Ponto de referência";
  const hasInfo = type !== "landmark" || Boolean(place.description);

  useEffect(() => {
    closeButton.current?.focus({ preventScroll: true });
  }, []);

  return <section className={onEdit ? styles.overlay : styles.sheet}
    aria-label={(onEdit ? "Resumo de " : "Ficha completa de ") + place.name}
    onKeyDown={(event) => {
      if (event.key === "Escape") onClose();
    }}>
    <header className={styles.header}>
      <Icon className={styles.symbol} aria-hidden="true" />
      <div className={styles.title}>
        <p>{campus.name} · <span>{category}</span></p>
        <h2 tabIndex={-1} ref={headingRef}>{place.name}</h2>
        {(!place.active || building?.active === false) && <small>Oculto no guia</small>}
      </div>
      {onEdit ? <Button ref={closeButton} type="button" variant="ghost" size="icon"
        aria-label="Fechar resumo" onClick={onClose}><X aria-hidden="true" /></Button>
        : <Button type="button" variant="ghost" onClick={onClose} aria-label="Fechar ficha e voltar ao mapa">
          <ArrowUp aria-hidden="true" />Voltar ao mapa
        </Button>}
    </header>
    <div className={styles.body}>
      {!onEdit && type === "building" ? <BuildingSheet data={data} /> : <>
        {hasInfo && <PlaceInfo data={data} onPreview={onPreview} />}
        <PlaceGallery data={data} />
      </>}
    </div>
    {onEdit && <footer className={styles.actions}>
      <Button type="button" onClick={() => onPreview(type + ":" + place.id)}>
        <FileText aria-hidden="true" />Abrir ficha completa
      </Button>
      <Button type="button" variant="outline" onClick={onEdit}>
        <Pencil aria-hidden="true" />Editar neste painel
      </Button>
    </footer>}
  </section>;
}
