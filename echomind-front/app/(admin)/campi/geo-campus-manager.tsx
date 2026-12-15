"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp, Building2, ChevronDown, DoorOpen, MapPin, MapPinPlus, QrCode, University,
} from "lucide-react";
import { toast } from "sonner";
import { configApi } from "@/lib/api";
import { geoCampusApi, type Building, type Campus, type IndoorSpace, type Landmark, type PublicPlace } from "@/lib/geocampus-api";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { CampusDirectory } from "./campus-directory";
import { CampusPointForm, emptyPointForm } from "./campus-point-form";
import { GeoCampusMap, type GeoPoint } from "./geo-campus-map";
import { PlaceMediaManager } from "./place-media-manager";
import { PlaceQrCode } from "./place-qr-code";
import { CampusBuildingManager } from "./campus-building-manager";
import { CampusPlacePanel } from "./campus-place-panel";
import { CampusGuideView, type MapSelection } from "../../(public)/components/campus-guide-view";
import { campusModelKey, type MapPlace } from "../../(public)/components/campus-guide/places";
import knowledge from "../base-de-conhecimento/knowledge-base.module.css";
import styles from "./campi.module.css";

const noPlaceLinks = {};

function pointFromForm({ lat, lng }: typeof emptyPointForm): GeoPoint | null {
  const point = { lat: Number(lat), lng: Number(lng) };
  return lat.trim() && lng.trim() && Math.abs(point.lat) <= 90 && Math.abs(point.lng) <= 180 ? point : null;
}

export function GeoCampusManager() {
  const [campuses, setCampuses] = useState<Campus[]>([]);
  const [campusId, setCampusId] = useState("");
  const [publicSlug, setPublicSlug] = useState("");
  const [loadingCampuses, setLoadingCampuses] = useState(true);
  const [campusError, setCampusError] = useState(false);
  const [map, setMap] = useState<{ campusId: string; buildings: Building[]; spaces: IndoorSpace[]; landmarks: Landmark[] }>();
  const [mapError, setMapError] = useState("");
  const [search, setSearch] = useState("");
  const [editor, setEditor] = useState<{ id?: string; origin: GeoPoint | null } | null>(null);
  const [form, setForm] = useState(emptyPointForm);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Landmark | null>(null);
  const [removing, setRemoving] = useState(false);
  const [focusRequest, setFocusRequest] = useState<{ id: string; point: GeoPoint & { name: string } } | null>(null);
  const [selection, setSelection] = useState<MapSelection | null>(null);
  const [preview, setPreview] = useState<{ id: string } | null>(null);
  const [detail, setDetail] = useState<{ id: string } | null>(null);
  const [unavailableModel, setUnavailableModel] = useState("");
  const mapRequest = useRef(0);
  const selectedCampus = useRef("");
  const preparedCampuses = useRef(new Set<string>());
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const editorTrigger = useRef<HTMLElement | null>(null);
  const newPointButton = useRef<HTMLButtonElement>(null);
  const deleteTrigger = useRef<HTMLButtonElement | null>(null);
  const detailHeading = useRef<HTMLHeadingElement>(null);
  const previewHeading = useRef<HTMLHeadingElement>(null);
  const viewer = useRef<HTMLDivElement>(null);

  const campus = campuses.find((item) => item.id === campusId);
  const campusMap = map?.campusId === campusId ? map : undefined;
  const modelKey = campusModelKey(campus);
  const shouldPrepareModel = modelKey === "anapolis" && !campus?.model_defaults_applied;
  const origin = useMemo<[number, number] | undefined>(() => campus && modelKey !== "anapolis"
    ? [campus.center_lng, campus.center_lat] : undefined, [campus, modelKey]);
  const onModelUnavailable = useCallback(() => setUnavailableModel(campusId), [campusId]);
  const roomsByBuilding = useMemo(() => {
    const groups = new Map<string, IndoorSpace[]>();
    for (const space of campusMap?.spaces ?? []) {
      const rooms = groups.get(space.building_id) ?? [];
      rooms.push(space);
      groups.set(space.building_id, rooms);
    }
    return groups;
  }, [campusMap?.spaces]);
  // A consulta acompanha os dados salvos, independentemente da ficha em edição.
  const placeDetails = useMemo(() => {
    const details = new Map<string, PublicPlace>();
    if (!campus || !campusMap) return details;
    for (const place of campusMap.buildings) {
      const spaces = roomsByBuilding.get(place.id) ?? [];
      details.set("building:" + place.id, { type: "building", campus, place, spaces, building: null });
      for (const room of spaces) {
        details.set("space:" + room.id, { type: "space", campus, place: room, building: place });
      }
    }
    for (const place of campusMap.landmarks) {
      details.set("landmark:" + place.id, { type: "landmark", campus, place, building: null });
    }
    return details;
  }, [campus, campusMap, roomsByBuilding]);
  const mapPlaces = useMemo<MapPlace[]>(() => {
    if (!campusMap) return [];
    return [
      ...campusMap.buildings.map((item): MapPlace => ({
        ...item, id: `building:${item.id}`, kind: item.category, destinationId: item.model_destination_id,
        coordinates: [item.entrance_lng, item.entrance_lat], href: "",
      })),
      ...campusMap.landmarks.map((item): MapPlace => ({
        ...item, id: `landmark:${item.id}`, kind: "Ponto de referência", coordinates: [item.lng, item.lat], href: "",
      })),
    ];
  }, [campusMap]);
  const selectMapPlace = useCallback((next: MapSelection | null) => {
    if (next) setFocusRequest(null);
    setSelection(next);
  }, []);
  const manageMapPlace = useCallback((id: string) => {
    setFocusRequest(null);
    setDetail({ id });
  }, []);
  const building = campusMap?.buildings.find((item) => "building:" + item.id === detail?.id);
  const media = campusMap?.landmarks.find((item) => "landmark:" + item.id === detail?.id);
  const draftPoint = editor ? pointFromForm(form) : null;

  useEffect(() => {
    let active = true;
    void Promise.all([geoCampusApi.campuses.list(), configApi.get().catch(() => null)]).then(([items, config]) => {
      if (!active) return;
      const published = items.filter((item) => item.active);
      setCampuses(published);
      setPublicSlug(config?.public_slug ?? "");
      selectedCampus.current = published[0]?.id ?? "";
      setCampusId(selectedCampus.current);
    }).catch(() => { if (active) setCampusError(true); })
      .finally(() => { if (active) setLoadingCampuses(false); });
    return () => { active = false; };
  }, []);

  const loadMap = useCallback(async (id: string, prepare = false) => {
    const request = ++mapRequest.current;
    try {
      const structure = async () => {
        if (prepare && !preparedCampuses.current.has(id)) {
          await geoCampusApi.campuses.prepareModel(id);
          preparedCampuses.current.add(id);
        }
        return Promise.all([geoCampusApi.buildings.list(id), geoCampusApi.spaces.list(id)]);
      };
      const [[buildings, spaces], landmarks] = await Promise.all([structure(), geoCampusApi.landmarks.list(id)]);
      if (mapRequest.current !== request) return;
      setMap({ campusId: id, buildings, spaces, landmarks });
      setMapError("");
    } catch (error) {
      if (mapRequest.current === request) setMapError("Não foi possível carregar os dados deste campus.");
      throw error;
    }
  }, []);

  useEffect(() => {
    if (!campusId) return;
    void loadMap(campusId, shouldPrepareModel).catch(() => {});
    return () => { mapRequest.current += 1; };
  }, [campusId, loadMap, shouldPrepareModel]);

  useEffect(() => {
    if (editor) editorHeading.current?.focus();
    else if (editorTrigger.current) {
      (editorTrigger.current.isConnected ? editorTrigger.current : newPointButton.current)?.focus();
      editorTrigger.current = null;
    }
  }, [editor]);
  useEffect(() => {
    if (!detail) return;
    detailHeading.current?.focus({ preventScroll: true });
    detailHeading.current?.scrollIntoView?.({ block: "start" });
  }, [detail]);
  useEffect(() => {
    if (!preview) return;
    previewHeading.current?.focus({ preventScroll: true });
    previewHeading.current?.scrollIntoView?.({ block: "start" });
  }, [preview]);

  function openPreview(id: string) {
    setPreview({ id });
  }

  function returnToMap() {
    viewer.current?.focus({ preventScroll: true });
    viewer.current?.scrollIntoView?.({ block: "start" });
  }

  function selectCampus(id: string) {
    mapRequest.current += 1;
    selectedCampus.current = id;
    setCampusId(id);
    setMap(undefined);
    setMapError("");
    editorTrigger.current = null;
    setEditor(null);
    setSearch("");
    setFocusRequest(null);
    setSelection(null);
    setPreview(null);
    setDetail(null);
    setUnavailableModel("");
  }

  function openEditor(landmark?: Landmark) {
    editorTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setFocusRequest(null);
    setEditor({ id: landmark?.id, origin: landmark ? { lat: landmark.lat, lng: landmark.lng } : null });
    setForm(landmark ? {
      name: landmark.name, description: landmark.description ?? "",
      lat: String(landmark.lat), lng: String(landmark.lng), active: landmark.active,
    } : emptyPointForm);
  }

  function closeEditor() {
    setEditor(null);
  }

  function pickPoint(point: GeoPoint) {
    setForm((current) => ({ ...current, lat: point.lat.toFixed(7), lng: point.lng.toFixed(7) }));
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!campusMap || !editor || saving) return;
    const point = pointFromForm(form);
    const name = form.name.trim();
    if (name.length < 2 || !point) {
      toast.error("Informe um nome com pelo menos dois caracteres e marque um ponto válido.");
      return;
    }
    setSaving(true);
    try {
      const payload = { ...point, name, description: form.description.trim() || null, active: form.active };
      const saved = editor.id
        ? await geoCampusApi.landmarks.update(campusId, editor.id, payload)
        : await geoCampusApi.landmarks.create(campusId, payload);
      setMap((current) => current?.campusId === campusId ? {
        ...current, landmarks: [...current.landmarks.filter((item) => item.id !== saved.id), saved]
          .sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
      } : current);
      void loadMap(campusId).catch(() => {});
      setSearch("");
      closeEditor();
      if (!editor.id) manageMapPlace("landmark:" + saved.id);
      toast.success(editor.id ? "Ponto atualizado." : "Ponto cadastrado.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível salvar o ponto.");
    } finally { setSaving(false); }
  }

  async function remove() {
    if (!deleteTarget || removing) return;
    setRemoving(true);
    try {
      await geoCampusApi.landmarks.delete(deleteTarget.campus_id, deleteTarget.id);
      setMap((current) => current?.campusId === deleteTarget.campus_id ? {
        ...current, landmarks: current.landmarks.filter((item) => item.id !== deleteTarget.id),
      } : current);
      void loadMap(deleteTarget.campus_id).catch(() => {});
      setFocusRequest(null);
      if (media?.id === deleteTarget.id) setDetail(null);
      if (preview?.id === "landmark:" + deleteTarget.id) setPreview(null);
      setDeleteTarget(null);
      toast.success("Ponto excluído.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível excluir o ponto.");
    } finally { setRemoving(false); }
  }

  const showModel = modelKey && unavailableModel !== campusId;
  const locate = useCallback((place: Building | Landmark) => {
    const isBlock = "entrance_lat" in place;
    const coordinates = isBlock ? { lat: place.entrance_lat, lng: place.entrance_lng } : { lat: place.lat, lng: place.lng };
    setFocusRequest({
      id: (isBlock ? "building:" : "landmark:") + place.id,
      point: { ...coordinates, name: place.name },
    });
    if (!showModel) viewer.current?.scrollIntoView?.({ block: "nearest" });
  }, [showModel]);

  async function refreshCampus() {
    if (selectedCampus.current === campusId) await loadMap(campusId);
  }

  const selected = showModel ? selection : focusRequest;
  const mapPlace = selected && placeDetails.get(selected.id);
  const previewPlace = preview && placeDetails.get(preview.id);
  const detailPlace = building ?? media;

  return <section className={`${knowledge.section} ${styles.manager}`} aria-labelledby="campus-title">
    <header className={styles.campusBar}>
      <div className={`${knowledge.heading} ${styles.heading}`}>
        <h1 id="campus-title">Mapa dos Campi</h1>
        {campusMap && <ul className={styles.summary} aria-label="Resumo do campus">
          <li><Building2 aria-hidden="true" />{campusMap.buildings.length} {campusMap.buildings.length === 1 ? "bloco" : "blocos"}</li>
          <li><DoorOpen aria-hidden="true" />{campusMap.spaces.length} {campusMap.spaces.length === 1 ? "local interno" : "locais internos"}</li>
          <li><MapPin aria-hidden="true" />{campusMap.landmarks.length} {campusMap.landmarks.length === 1 ? "ponto" : "pontos"}</li>
        </ul>}
      </div>
      <div className={styles.tools}>
        {campus && <div className={styles.campusPicker}>
          <University aria-hidden="true" />
          <Label htmlFor="campus-select" className="sr-only">Campus</Label>
          <select id="campus-select" value={campusId} onChange={(event) => selectCampus(event.target.value)}
            disabled={saving || removing} title={campus.name}>
            {campuses.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <ChevronDown aria-hidden="true" />
        </div>}
        {campusMap && !editor && <Button ref={newPointButton} onClick={() => openEditor()}>
          <MapPinPlus aria-hidden="true" />Novo ponto
        </Button>}
      </div>
    </header>

    {loadingCampuses && <p role="status">Carregando campi...</p>}
    {campusError && <p role="alert">Não foi possível carregar os campi. Atualize a página para tentar novamente.</p>}
    {!loadingCampuses && !campusError && !campus && <p role="status">Nenhum campus publicado. Para falar com a equipe EchoMind, acesse Configurações.</p>}
    {mapError && <div role="alert" className="flex flex-wrap items-center gap-3">{mapError}
      <Button variant="outline" onClick={() => void loadMap(campusId, shouldPrepareModel).catch(() => {})}>Tentar novamente</Button>
    </div>}
    {campus && !campusMap && !mapError && <p role="status">Carregando mapa...</p>}

    {campus && campusMap && <div className={styles.workspace}>
      <div ref={viewer} tabIndex={-1} className={styles.viewer}>
        {showModel && <div hidden={Boolean(editor)}>
          <CampusGuideView key={campus.id} modelKey={modelKey} origin={origin} places={mapPlaces} placeLinks={noPlaceLinks}
            showUnlinked={false} focusRequest={focusRequest} onUnavailable={onModelUnavailable} onSelectPlace={selectMapPlace} />
        </div>}
        {(editor || !showModel) && <GeoCampusMap key={campus.id}
          center={{ lat: campus.center_lat, lng: campus.center_lng }} zoom={campus.zoom}
          buildings={editor ? undefined : campusMap.buildings} landmarks={campusMap.landmarks}
          draftPoint={draftPoint} focusPoint={editor?.origin ?? focusRequest?.point ?? null}
          onLocate={editor ? undefined : locate} onPickPoint={editor && !saving ? pickPoint : undefined} />}
        <div id="campus-map-selection">
          {!editor && mapPlace && selected && <CampusPlacePanel key={selected.id} data={mapPlace}
            onPreview={openPreview} onEdit={() => manageMapPlace(selected.id)}
            onClose={() => {
              if (selection) selection.close();
              else {
                setFocusRequest(null);
                viewer.current?.focus({ preventScroll: true });
              }
            }} />}
        </div>
        {!editor && <p id="geo-map-instructions" className="sr-only">Use a lista de locais para centralizar o mapa.</p>}
      </div>
      <div className={styles.sidePanel}>
        <div hidden={Boolean(editor)} className={styles.browse}>
          <CampusDirectory modelKey={modelKey} search={search} onSearch={setSearch}
            buildings={campusMap.buildings} roomsByBuilding={roomsByBuilding} landmarks={campusMap.landmarks}
            onLocate={locate} onManage={manageMapPlace} onEdit={openEditor}
            onDelete={(point, trigger) => {
              deleteTrigger.current = trigger;
              setDeleteTarget(point);
            }} />
        </div>
        {editor && <CampusPointForm headingRef={editorHeading} editing={Boolean(editor.id)}
          saving={saving} value={form} onChange={setForm} onSubmit={save} onCancel={closeEditor} />}
      </div>
    </div>}

    {campus && detailPlace && <Card className={knowledge.documentCard}>
      <CardHeader className={`${knowledge.documentHeader} ${styles.panelHeader}`}>
        <div className={styles.panelTitle}>
          {building ? <Building2 aria-hidden="true" /> : <QrCode aria-hidden="true" />}
          <CardTitle><h2 ref={detailHeading} tabIndex={-1}>
            {building ? building.name : "Fotos e QR Code de " + detailPlace.name}
          </h2></CardTitle>
        </div>
        <Button type="button" variant="ghost" onClick={() => {
          setDetail(null);
          returnToMap();
        }}><ArrowUp aria-hidden="true" />Voltar ao mapa</Button>
      </CardHeader>
      <CardContent className={knowledge.documentBody}>
        {building && <CampusBuildingManager key={building.id} building={building} spaces={roomsByBuilding.get(building.id) ?? []}
          publicSlug={publicSlug} onChanged={refreshCampus} onPreview={openPreview} />}
        {media && <div key={media.id} className={styles.media}>
          <PlaceMediaManager campusId={campus.id} placeType="landmark" placeId={media.id}
            placeName={media.name} photos={media.photos} onChanged={refreshCampus} />
          <PlaceQrCode publicSlug={publicSlug} placeType="landmark" publicCode={media.public_code} placeName={media.name}
            onOpen={() => openPreview("landmark:" + media.id)} />
        </div>}
      </CardContent>
    </Card>}
    {previewPlace && <CampusPlacePanel key={preview.id} data={previewPlace} headingRef={previewHeading}
      onPreview={openPreview} onClose={() => {
        setPreview(null);
        returnToMap();
      }} />}
    <AlertDialog open={Boolean(deleteTarget)} onOpenChange={(open) => { if (!open && !removing) setDeleteTarget(null); }}>
      <AlertDialogContent className={`${knowledge.dialog} ${styles.confirm}`} onCloseAutoFocus={(event) => {
        event.preventDefault();
        (deleteTrigger.current?.isConnected ? deleteTrigger.current : newPointButton.current)?.focus();
      }}>
        <AlertDialogHeader><AlertDialogTitle>Excluir {deleteTarget?.name}?</AlertDialogTitle>
          <AlertDialogDescription>O ponto e suas fotos serão removidos do guia público.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel disabled={removing}>Cancelar</AlertDialogCancel>
          <AlertDialogAction className={styles.deletePoint} disabled={removing} onClick={(event) => { event.preventDefault(); void remove(); }}>Excluir</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </section>;
}
