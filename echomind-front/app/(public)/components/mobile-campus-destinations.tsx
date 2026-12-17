import { useRef, useState } from "react";
import Link from "next/link";
import { Building2, ChevronRight, MapPin } from "lucide-react";
import type { Building, Landmark } from "@/lib/geocampus-api";
import { normalizePlaceText, type AnapolisDestination, type MapPlace } from "./campus-guide/places";
import styles from "./public-campus-navigator.module.css";

type Destination = {
  id: string;
  name: string;
  code?: string;
  landmark?: boolean;
  href: string;
  spaces?: { name: string; floor?: string | null; href?: string }[];
};

export function MobileCampusDestinations({ destinations, placeLinks, places, buildings, landmarks, onLocate }: {
  destinations: AnapolisDestination[];
  placeLinks: Record<string, string>;
  places: MapPlace[];
  buildings: Building[];
  landmarks: Landmark[];
  onLocate?: (id: string) => void;
}) {
  const [selectedId, setSelectedId] = useState("");
  const details = useRef<HTMLElement>(null);
  const published = new Map(places.map(place => [place.destinationId, place]));
  const visible = new Set(buildings.map(building => `place-building-${building.public_code}`));
  const points = new Set(landmarks.map(landmark => `place-landmark-${landmark.public_code}`));
  const blocks: Destination[] = destinations.map(destination => {
    const place = published.get(destination.id);
    return {
      id: destination.id,
      name: place?.name ?? destination.name,
      code: destination.shortName,
      href: placeLinks[destination.id],
      spaces: place?.spaces ?? destination.laboratories?.map(name => ({ name })),
    };
  });
  blocks.push(...places.filter(place => visible.has(place.id)));
  const references = places.filter(place => points.has(place.id));
  if (onLocate) blocks.push(...references.map(place => ({ ...place, landmark: true })));

  // A seleção do diretório não deve abrir uma ficha nem aproximar a câmera.
  const selected = blocks.find(block => block.id === selectedId)
    ?? blocks.find(block => block.id === "bloco-a" || normalizePlaceText(block.name) === "bloco a")
    ?? blocks[0];

  return (
    <div id="campus-destinations">
      <div className={styles.blockList} role="group" aria-label="Blocos e locais">
        {blocks.map(block => (
          <button key={block.id} type="button" aria-pressed={block.id === selected?.id}
            aria-controls="campus-block-details" onClick={event => {
              setSelectedId(block.id);
              event.currentTarget.scrollIntoView({ block: "nearest", inline: "nearest" });
              requestAnimationFrame(() => details.current?.scrollIntoView({ block: "nearest" }));
            }}>
            <span className={styles.destinationIcon} aria-hidden="true">
              {block.landmark ? <MapPin /> : block.code && block.code.length <= 3 ? block.code : <Building2 />}
            </span>
            {block.name}
          </button>
        ))}
        {!onLocate && references.map(place => (
          <Link key={place.id} href={place.href} aria-label={`Ver ficha de ${place.name}`}>
            <MapPin aria-hidden="true" />{place.name}
          </Link>
        ))}
      </div>
      {selected && (
        <section id="campus-block-details" ref={details} className={styles.blockDetails}
          aria-label={`Detalhes de ${selected.name}`} aria-live="polite">
          <div>
            <h3>{selected.name}</h3>
            {onLocate && <button type="button" onClick={() => onLocate(selected.id)}>Ver no mapa</button>}
            <Link href={selected.href} aria-label={`Ver ficha de ${selected.name}`}>Ver ficha</Link>
          </div>
          {!!selected.spaces?.length && (
            <ul aria-label="Laboratórios e espaços">
              {selected.spaces.map(({ name, floor, href }) => (
                <li key={href ?? name}>
                  <Link href={href ?? selected.href}>
                    <span>{name}{floor ? ` · ${floor}` : ""}</span>
                    <ChevronRight aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
