import { useEffect, useRef, useState, type FormEvent } from "react";
import { DoorOpen, Pencil, Plus, QrCode, Save, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { anapolisDestinations } from "@/app/(public)/components/campus-guide/places";
import { geoCampusApi, type Building, type BuildingAccessStatus, type IndoorSpace } from "@/lib/geocampus-api";
import { PlaceMediaManager } from "./place-media-manager";
import { PlaceQrCode } from "./place-qr-code";
import knowledge from "../base-de-conhecimento/knowledge-base.module.css";
import styles from "./campi.module.css";

function SpaceForm({ building, space, onChanged, onClose }: {
  building: Building;
  space: IndoorSpace | undefined;
  onChanged: () => Promise<void>;
  onClose: () => void;
}) {
  const [saving, setSaving] = useState(false);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name") ?? "").trim();
    const kind = String(form.get("kind") ?? "").trim();
    if (name.length < 2 || kind.length < 2) {
      toast.error("Informe um nome e um tipo com pelo menos dois caracteres.");
      return;
    }
    const details = {
      name, kind, floor: String(form.get("floor") ?? "").trim() || null,
      description: String(form.get("description") ?? "").trim() || null,
      active: form.has("active"),
    };
    setSaving(true);
    try {
      if (space) await geoCampusApi.spaces.update(building.campus_id, space.id, details);
      else await geoCampusApi.spaces.create(building.campus_id, building.id, details);
      toast.success("Local interno salvo.");
      await onChanged().catch(() => {});
      onClose();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível salvar o local interno.");
    } finally {
      setSaving(false);
    }
  }

  return <form className="grid gap-3 rounded-lg border p-4" onSubmit={(event) => void save(event)}>
    <h4 className="font-medium">{space ? "Editar local interno" : "Novo local interno"}</h4>
    <div className={styles.fields}>
      <label className="grid gap-2 text-sm">Nome do local interno<Input name="name" defaultValue={space?.name} required minLength={2} maxLength={200} disabled={saving} /></label>
      <label className="grid gap-2 text-sm">Tipo<Input name="kind" defaultValue={space?.kind ?? "sala"} required minLength={2} maxLength={100} disabled={saving} /></label>
      <label className="grid gap-2 text-sm">Piso<Input name="floor" defaultValue={space?.floor ?? ""} maxLength={50} disabled={saving} /></label>
    </div>
    <label className="grid gap-2 text-sm">Descrição do local interno<Textarea name="description" defaultValue={space?.description ?? ""} maxLength={2000} disabled={saving} /></label>
    <label className="flex items-center gap-2 text-sm"><input name="active" type="checkbox" defaultChecked={space?.active ?? true} disabled={saving} />Visível na ficha pública</label>
    <div className="flex flex-wrap gap-2"><Button type="submit" disabled={saving}>Salvar local interno</Button>
      <Button type="button" variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button></div>
  </form>;
}

// Referência de acesso da ficha da maquete. Campos vazios voltam ao texto e ao status da maquete.
function AccessForm({ building, onChanged }: { building: Building; onChanged: () => Promise<void> }) {
  const [saving, setSaving] = useState(false);
  const fallback = anapolisDestinations.find((destination) => destination.id === building.model_destination_id)?.entry;
  const fallbackStatus = fallback?.status === "confirmed" ? "Entrada confirmada" : "Entrada a confirmar";

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = new FormData(event.currentTarget);
    const status = String(form.get("access_status") ?? "");
    const access = {
      access_status: status === "confirmed" || status === "unconfirmed" ? status as BuildingAccessStatus : null,
      access_description: String(form.get("access_description") ?? "").trim() || null,
    };
    setSaving(true);
    try {
      await geoCampusApi.buildings.updateAccess(building.campus_id, building.id, access);
      toast.success("Referência de acesso salva.");
      await onChanged().catch(() => {});
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível salvar a referência de acesso.");
    } finally {
      setSaving(false);
    }
  }

  return <form className={styles.access} aria-labelledby="building-access-title" onSubmit={(event) => void save(event)}>
    <div className="grid gap-1">
      <h3 id="building-access-title" className="flex items-center gap-2"><DoorOpen aria-hidden="true" className="size-5 text-primary" />Referência de acesso</h3>
      <p className="text-sm text-muted-foreground">Aparece na ficha do bloco na maquete. Deixe em branco para usar o texto da maquete.</p>
    </div>
    <div className={styles.fields}>
      <div className={knowledge.search}>
        <Label htmlFor="building-access-status">Status da entrada</Label>
        <select id="building-access-status" name="access_status" defaultValue={building.access_status ?? ""} disabled={saving}
          className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50">
          <option value="">{fallback ? `Usar o da maquete (${fallbackStatus})` : "Usar o da maquete"}</option>
          <option value="confirmed">Entrada confirmada</option>
          <option value="unconfirmed">Entrada a confirmar</option>
        </select>
      </div>
      <div className={knowledge.search}>
        <Label htmlFor="building-access-description">Como chegar à entrada</Label>
        <Textarea id="building-access-description" name="access_description" defaultValue={building.access_description ?? ""} maxLength={2000}
          placeholder={fallback?.description ?? ""} disabled={saving} className="min-h-24 rounded-lg bg-background" />
      </div>
    </div>
    <div><Button type="submit" disabled={saving}><Save aria-hidden="true" />Salvar referência de acesso</Button></div>
  </form>;
}

export function CampusBuildingManager({ building, spaces, publicSlug, onChanged, onPreview }: {
  building: Building;
  spaces: IndoorSpace[];
  publicSlug: string;
  onPreview: (id: string) => void;
  onChanged: () => Promise<void>;
}) {
  const [renaming, setRenaming] = useState(false);
  const [spaceEditor, setSpaceEditor] = useState<string | "new" | null>(null);
  const [photoSpaceId, setPhotoSpaceId] = useState<string | null>(null);
  const editing = spaces.find((space) => space.id === spaceEditor);
  const photoSpace = spaces.find((space) => space.id === photoSpaceId);
  const photoHeading = useRef<HTMLHeadingElement>(null);
  const photoTrigger = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!photoSpaceId) return;
    photoHeading.current?.focus({ preventScroll: true });
    photoHeading.current?.scrollIntoView?.({ block: "start" });
  }, [photoSpaceId]);

  async function rename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (renaming) return;
    const name = String(new FormData(event.currentTarget).get("name") ?? "").trim();
    if (name.length < 2) {
      toast.error("Informe um nome com pelo menos dois caracteres.");
      return;
    }
    if (name === building.name) return;
    setRenaming(true);
    try {
      await geoCampusApi.buildings.rename(building.campus_id, building.id, name);
      toast.success("Nome do bloco atualizado.");
      await onChanged().catch(() => {});
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível renomear o bloco.");
    } finally {
      setRenaming(false);
    }
  }

  return <>
    <form className={styles.rename} onSubmit={(event) => void rename(event)}>
      <div className={knowledge.search}>
        <Label htmlFor="campus-building-name">Nome do bloco</Label>
        <Input key={building.name} id="campus-building-name" name="name" defaultValue={building.name}
          required minLength={2} maxLength={200} disabled={renaming} />
      </div>
      <Button type="submit" disabled={renaming}><Save aria-hidden="true" />Salvar nome do bloco</Button>
    </form>
    {building.model_destination_id && <AccessForm key={`${building.access_status}:${building.access_description}`}
      building={building} onChanged={onChanged} />}
    <div className={styles.media}>
      <PlaceMediaManager campusId={building.campus_id} placeType="building" placeId={building.id} placeName={building.name}
        photos={building.photos} onChanged={onChanged} />
      <PlaceQrCode publicSlug={publicSlug} placeType="building" publicCode={building.public_code} placeName={building.name}
        onOpen={() => onPreview("building:" + building.id)} />
    </div>
    <section className="grid gap-3 border-t pt-4" aria-labelledby="indoor-places-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="indoor-places-title" className="flex items-center gap-2 font-semibold"><DoorOpen aria-hidden="true" className="size-5 text-primary" />Locais internos</h3>
        <Button type="button" variant="outline" onClick={() => setSpaceEditor("new")}><Plus aria-hidden="true" />Novo local interno</Button>
      </div>
      {spaceEditor && <SpaceForm key={spaceEditor} space={editing} building={building} onChanged={onChanged}
        onClose={() => setSpaceEditor(null)} />}
      {spaces.length ? <ul className="grid gap-2">
        {spaces.map((space) => <li key={space.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className="font-medium">{space.name}{space.floor ? " · " + space.floor : ""}</p>
            {space.description && <p className="text-sm text-muted-foreground">{space.description}</p>}
            {!space.active && <p className="text-xs text-muted-foreground">Oculto no portal</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" type="button" onClick={() => setSpaceEditor(space.id)} aria-label={"Editar " + space.name}><Pencil aria-hidden="true" />Editar</Button>
            <Button variant="outline" type="button" onClick={(event) => {
              photoTrigger.current = event.currentTarget;
              setPhotoSpaceId(space.id);
            }}
              aria-label={"Fotos e QR Code de " + space.name}><QrCode aria-hidden="true" />Fotos e QR Code</Button>
          </div>
        </li>)}
      </ul> : <p className="text-sm text-muted-foreground">Nenhum local interno cadastrado neste bloco.</p>}
      {photoSpace && <section className="grid min-w-0 gap-3" aria-labelledby="space-photos-title">
        <div className="flex items-center justify-between gap-2">
          <h4 id="space-photos-title" tabIndex={-1} ref={photoHeading} className="scroll-mt-6 font-semibold [overflow-wrap:anywhere]">
            Fotos e QR Code de {photoSpace.name}
          </h4>
          <Button type="button" size="icon" variant="ghost" aria-label="Fechar fotos do local interno" onClick={() => {
            setPhotoSpaceId(null);
            photoTrigger.current?.focus();
          }}><X aria-hidden="true" /></Button>
        </div>
        <div key={photoSpace.id} className={styles.media}>
          <PlaceMediaManager campusId={building.campus_id} placeType="space" placeId={photoSpace.id}
            placeName={photoSpace.name} photos={photoSpace.photos} onChanged={onChanged} />
          <PlaceQrCode publicSlug={publicSlug} placeType="space" onOpen={() => onPreview("space:" + photoSpace.id)}
            publicCode={photoSpace.public_code} placeName={photoSpace.name} />
        </div>
      </section>}
    </section>
  </>;
}
