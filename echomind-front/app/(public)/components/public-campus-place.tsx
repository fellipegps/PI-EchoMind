"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { ArrowLeft, Building2, Camera, MapPin } from "lucide-react";

import { campusPhotoUrl, geoCampusApi, publicPlaceHref } from "@/lib/geocampus-api";
import type { PlacePhoto, PlaceType, PublicPlace } from "@/lib/geocampus-api";
import { FramedPage } from "@/components/framed-page";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

function ReferencePhoto({ photo, name, index }: { photo: PlacePhoto; name: string; index: number }) {
  const [failed, setFailed] = useState(false);
  return <figure className="min-w-0 overflow-hidden rounded-2xl border border-border bg-muted">
    {failed ? <p role="status" className="p-6 text-sm text-muted-foreground">Esta foto está indisponível no momento.</p>
      : <Image src={campusPhotoUrl(photo.url)} alt={photo.caption || `${name}, foto de referência ${index + 1}`}
          width={1200} height={900} unoptimized className="h-auto max-h-[560px] w-full object-contain"
          onError={() => setFailed(true)} />}
    {photo.caption && <figcaption className="px-4 py-3 text-sm text-muted-foreground">{photo.caption}</figcaption>}
  </figure>;
}

export function PublicCampusPhotos({ photos, name }: { photos: PlacePhoto[]; name: string }) {
  return <section aria-labelledby="reference-photos-title" className="space-y-4 border-t border-border pt-6">
    <h2 id="reference-photos-title" className="flex items-center gap-2 text-lg font-semibold tracking-tight"><Camera aria-hidden="true" className="size-5" />Fotos de referência</h2>
    {photos.length ? <div className="grid min-w-0 gap-4 sm:grid-cols-2">
      {photos.slice().sort((left, right) => left.sort_order - right.sort_order).map((photo, index) =>
        <ReferencePhoto key={`${photo.id}:${photo.url}`} photo={photo} name={name} index={index} />)}
    </div> : <Card className="rounded-2xl p-6 text-sm text-muted-foreground shadow-none">A instituição ainda não publicou fotos deste local.</Card>}
  </section>;
}

export function PublicCampusPlace({ publicSlug, type, publicCode }: {
  publicSlug: string;
  type: PlaceType;
  publicCode: string;
}) {
  const [data, setData] = useState<PublicPlace | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${publicSlug}/${type}/${publicCode}/${attempt}`;

  useEffect(() => {
    let cancelled = false;
    void geoCampusApi.publicPlace(publicSlug, type, publicCode).then((result) => {
      if (!cancelled) setData(result);
    }).catch(() => { if (!cancelled) setData(null); }).finally(() => {
      if (!cancelled) setLoadedKey(requestKey);
    });
    return () => { cancelled = true; };
  }, [publicSlug, type, publicCode, requestKey]);

  const loaded = loadedKey === requestKey;
  const place = loaded ? data?.place : null;
  const building = loaded ? data?.building : null;
  const kindLabel = type === "building" ? "Bloco ou prédio" : type === "space" ? "Espaço interno" : "Ponto de referência";

  return <FramedPage width="wide" actions={<Link href={`/p/${encodeURIComponent(publicSlug)}?tab=locais`}>
      <ArrowLeft aria-hidden="true" />Voltar aos locais do campus
    </Link>}>
    <div className="space-y-8">
      {!loaded ? <Card role="status" className="rounded-2xl p-6 shadow-none">Carregando informações do local…</Card>
        : !place || !data ? <Card className="gap-4 rounded-2xl p-6 shadow-none">
          <h1 className="text-2xl font-semibold">Local indisponível</h1>
          <p role="alert" className="text-sm text-muted-foreground">Não foi possível abrir esta ficha. Confira o endereço ou o QR Code com a instituição e tente novamente.</p>
          <Button type="button" className="w-fit" onClick={() => setAttempt((value) => value + 1)}>Tentar novamente</Button>
        </Card>
        : <>
          <header className="space-y-3">
            <p className="flex items-center gap-2 text-sm font-medium text-primary"><MapPin aria-hidden="true" className="size-4" />{data.campus.name} · {kindLabel}</p>
            <h1 className="text-3xl leading-tight font-[650] tracking-[-0.7px]">{place.name}</h1>
            {building && <p className="flex flex-wrap items-center gap-2 text-sm"><Building2 aria-hidden="true" className="size-4" />Fica no bloco <Link href={publicPlaceHref(publicSlug, "building", building.public_code)} className="inline-flex min-h-11 items-center rounded font-medium text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-4">{building.name}</Link></p>}
            {"floor" in place && place.floor && <p className="text-sm text-muted-foreground">Andar · {place.floor}</p>}
            {place.description && <p className="max-w-3xl whitespace-pre-wrap leading-relaxed">{place.description}</p>}
          </header>
          {Boolean(data.spaces?.length) && <section aria-labelledby="block-spaces-title" className="space-y-3 border-t border-border pt-6">
            <h2 id="block-spaces-title" className="text-lg font-semibold tracking-tight">Locais internos</h2>
            <ul className="grid gap-2 sm:grid-cols-2">
              {data.spaces?.map((space) => <li key={space.id} className="rounded-xl border border-border p-4">
                <Link href={publicPlaceHref(publicSlug, "space", space.public_code)} className="text-primary underline underline-offset-4">
                  {space.name}{space.floor ? ` · ${space.floor}` : ""}
                </Link>
                {space.description && <p className="text-sm text-muted-foreground">{space.description}</p>}
              </li>)}
            </ul>
          </section>}
          <PublicCampusPhotos photos={place.photos} name={place.name} />
        </>}
    </div>
  </FramedPage>;
}
