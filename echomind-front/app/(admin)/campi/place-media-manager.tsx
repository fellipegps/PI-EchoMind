"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, ImagePlus, Loader2, Trash2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { geoCampusApi, type PlacePhoto, type PlaceType } from "@/lib/geocampus-api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Props = {
  campusId: string;
  placeType: PlaceType;
  placeId: string;
  placeName: string;
  photos: PlacePhoto[];
  onChanged: () => Promise<void>;
};

export function PhotoPreview({ campusId, placeType, placeId, photo, placeName, className }: Omit<Props, "photos" | "onChanged"> & {
  photo: PlacePhoto;
  className?: string;
}) {
  const [preview, setPreview] = useState({ url: "", failed: false });
  useEffect(() => {
    let active = true;
    let objectUrl = "";
    void geoCampusApi.photos.content(campusId, placeType, placeId, photo.id)
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setPreview({ url: objectUrl, failed: false });
      })
      .catch(() => { if (active) setPreview({ url: "", failed: true }); });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [campusId, placeType, placeId, photo.id]);

  if (preview.failed) return <p role="status" className="p-4 text-sm text-muted-foreground">Prévia indisponível.</p>;
  if (!preview.url) return <p role="status" className="p-4 text-sm text-muted-foreground">Carregando foto...</p>;
  return <Image src={preview.url} alt={photo.caption || "Referência visual de " + placeName} width={420} height={280} unoptimized
    className={className ?? "h-28 w-full rounded-md object-contain"} />;
}

type SelectedPhoto = { id: string; file: File; url: string };

const fileKey = (file: File) => [file.name, file.size, file.lastModified].join(":");

export function PlaceMediaManager({ campusId, placeType, placeId, placeName, photos, onChanged }: Props) {
  const [files, setFiles] = useState<SelectedPhoto[]>([]);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const selectedRef = useRef<SelectedPhoto[]>([]);
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [deleting, setDeleting] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const operationPending = useRef(false);
  const inputId = `photos-${placeType}-${placeId}`;
  const controlsDisabled = busy || Boolean(deleting);

  useEffect(() => { selectedRef.current = files; }, [files]);
  // Object URLs of the local previews are released when the manager closes.
  useEffect(() => () => { selectedRef.current.forEach((item) => URL.revokeObjectURL(item.url)); }, []);

  function release(items: SelectedPhoto[]) {
    items.forEach((item) => URL.revokeObjectURL(item.url));
  }

  function unselect(id: string) {
    if (operationPending.current) return;
    release(files.filter((item) => item.id === id));
    setFiles(files.filter((item) => item.id !== id));
  }

  function selectPhotos(selection: FileList | null) {
    if (!selection?.length || operationPending.current) return;
    const selected = Array.from(selection);
    if (fileInput.current) fileInput.current.value = "";
    if (selected.some((file) => file.size > 5 * 1024 * 1024 || !["image/jpeg", "image/png", "image/webp"].includes(file.type))) {
      toast.error("Escolha fotos JPEG, PNG ou WebP de até 5 MiB cada.");
      return;
    }
    // New choices are added to the current selection; repeated files are ignored.
    const known = new Set(files.map((item) => item.id));
    const added: SelectedPhoto[] = [];
    for (const file of selected) {
      const id = fileKey(file);
      if (known.has(id)) continue;
      known.add(id);
      added.push({ id, file, url: URL.createObjectURL(file) });
    }
    if (added.length) setFiles([...files, ...added]);
  }

  const upload = async () => {
    if (!files.length || operationPending.current) return;
    operationPending.current = true;
    setBusy(true);
    const queue = files;
    setProgress({ done: 0, total: queue.length });
    let uploaded = 0;
    try {
      for (const item of queue) {
        await geoCampusApi.photos.upload(campusId, placeType, placeId, item.file, caption.trim() || undefined);
        uploaded += 1;
        setProgress({ done: uploaded, total: queue.length });
      }
      toast.success(uploaded + " foto(s) adicionada(s).");
      release(queue);
      setFiles([]);
      setCaption("");
    } catch (error) {
      toast.error((error instanceof Error ? error.message : "Não foi possível enviar as fotos.") + (uploaded ? " " + uploaded + " foto(s) já foram salvas." : ""));
      // A retry sends only the files that were not accepted by the server.
      release(queue.slice(0, uploaded));
      setFiles((current) => current.slice(uploaded));
    } finally {
      try {
        if (uploaded) await onChanged();
      } catch {
        toast.error("As fotos foram salvas, mas a lista não pôde ser atualizada. Abra este local novamente.");
      } finally {
        operationPending.current = false;
        setBusy(false);
        setProgress({ done: 0, total: 0 });
      }
    }
  };

  const remove = async (photoId: string) => {
    if (operationPending.current) return;
    operationPending.current = true;
    setDeleting(photoId);
    try {
      await geoCampusApi.photos.delete(campusId, placeType, placeId, photoId);
      await onChanged();
      toast.success("Foto removida.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível remover a foto.");
    } finally {
      operationPending.current = false;
      setDeleting("");
    }
  };

  return (
    <section aria-label={"Fotos de " + placeName} className="@container/photos flex min-w-0 flex-col gap-4 rounded-lg border border-border p-4 sm:p-5">
      <h3 className="font-medium">Fotos de referência</h3>
      {photos.length > 0 && (
        <ul aria-label="Fotos cadastradas" className="grid max-h-56 grid-cols-1 gap-3 overflow-y-auto @sm/photos:grid-cols-2 @2xl/photos:grid-cols-3">
          {photos.map((photo, index) => (
            <li key={photo.id} className="min-w-0 space-y-2 rounded-lg border p-3">
              <PhotoPreview campusId={campusId} placeType={placeType} placeId={placeId} placeName={placeName} photo={photo} />
              <p className="text-sm [overflow-wrap:anywhere]">{photo.caption || "Foto " + (index + 1)}</p>
              <Button variant="outline" size="sm" className="text-destructive" disabled={busy || Boolean(deleting)} onClick={() => void remove(photo.id)} aria-label={"Remover foto " + (index + 1) + " de " + placeName}>
                <Trash2 aria-hidden="true" className="size-4" />{deleting === photo.id ? "Removendo..." : "Remover foto"}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div
        data-dragging={dragging}
        className="flex min-h-40 flex-1 flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-input bg-muted/30 p-4 text-center data-[dragging=true]:border-primary data-[dragging=true]:bg-accent"
        onDragOver={(event) => {
          event.preventDefault();
          if (controlsDisabled || !event.dataTransfer.types.includes("Files")) return;
          event.dataTransfer.dropEffect = "copy";
          setDragging(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDragging(false);
          selectPhotos(event.dataTransfer.files);
        }}
      >
        <Label htmlFor={inputId} className="sr-only">Adicionar fotos de referência</Label>
        <input id={inputId} ref={fileInput} type="file" multiple accept="image/jpeg,image/png,image/webp"
          disabled={controlsDisabled} tabIndex={-1} className="sr-only" onChange={(event) => selectPhotos(event.target.files)} />
        <p role="status" className="max-w-full text-sm font-medium [overflow-wrap:anywhere]">
          {dragging ? "Solte as fotos aqui" : !files.length ? "Arraste as fotos para cá" :
            files.length === 1 ? files[0].file.name : `${files.length} fotos selecionadas`}
        </p>
        <Button type="button" variant="outline" disabled={controlsDisabled} aria-describedby={inputId + "-help"} onClick={() => fileInput.current?.click()}>
          <ImagePlus aria-hidden="true" />Escolher fotos
        </Button>
        <p id={inputId + "-help"} className="text-xs leading-5 text-muted-foreground">JPEG, PNG ou WebP · Até 5 MiB e 16 megapixels por foto.</p>
      </div>
      {files.length > 0 && (
        <ul aria-label="Fotos selecionadas para envio" className="grid grid-cols-2 gap-3 @sm/photos:grid-cols-3 @2xl/photos:grid-cols-4">
          {files.map((item, index) => {
            const sent = busy && index < progress.done;
            const sending = busy && index === progress.done;
            const waiting = busy && index > progress.done;
            return (
              <li key={item.id} data-state={sent ? "sent" : sending ? "sending" : waiting ? "waiting" : "selected"}
                className="group relative min-w-0 overflow-hidden rounded-lg border bg-muted/30 animate-in fade-in zoom-in-95 duration-200 motion-reduce:animate-none">
                <Image src={item.url} alt={"Prévia de " + item.file.name} width={240} height={160} unoptimized
                  className="aspect-[3/2] h-auto w-full object-cover transition-opacity duration-300 group-data-[state=waiting]:opacity-50" />
                {(sending || sent) && (
                  <div aria-hidden="true" className="absolute inset-0 flex items-center justify-center bg-background/60 backdrop-blur-[1px]">
                    {sending
                      ? <Loader2 className="size-6 animate-spin text-primary motion-reduce:animate-none" />
                      : <CheckCircle2 className="size-6 text-primary animate-in zoom-in-50 duration-200 motion-reduce:animate-none" />}
                  </div>
                )}
                <p className="truncate px-2 py-1.5 text-xs text-muted-foreground" title={item.file.name}>{item.file.name}</p>
                {!busy && (
                  <Button type="button" variant="secondary" size="icon" disabled={controlsDisabled}
                    className="absolute right-1.5 top-1.5 size-7 rounded-full shadow-sm"
                    aria-label={"Remover " + item.file.name + " da seleção"} onClick={() => unselect(item.id)}>
                    <X aria-hidden="true" className="size-4" />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {busy && progress.total > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>Enviando foto {Math.min(progress.done + 1, progress.total)} de {progress.total}</span>
            <span>{Math.round((progress.done / progress.total) * 100)}%</span>
          </div>
          <div role="progressbar" aria-label="Progresso do envio das fotos" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}
            aria-valuetext={progress.done + " de " + progress.total + " fotos enviadas"} className="relative h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out motion-reduce:transition-none"
              style={{ width: Math.max(4, (progress.done / progress.total) * 100) + "%" }} />
            <div aria-hidden="true" className="absolute inset-0 animate-pulse bg-primary/10 motion-reduce:animate-none" />
          </div>
        </div>
      )}
      <div className="space-y-2">
        <Label htmlFor={inputId + "-caption"}>Descrição das fotos selecionadas (opcional)</Label>
        <Input id={inputId + "-caption"} value={caption} maxLength={300} onChange={(event) => setCaption(event.target.value)} disabled={controlsDisabled} placeholder="Ex.: fachada vista da praça central" />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        {!photos.length && <p className="text-sm text-muted-foreground">Nenhuma foto cadastrada neste local.</p>}
        <Button type="button" className="ml-auto" onClick={() => void upload()} disabled={!files.length || controlsDisabled} aria-busy={busy}>
          {busy ? <Loader2 aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" /> : <Upload aria-hidden="true" className="size-4" />}
          {busy ? "Enviando fotos..." : "Enviar fotos"}
        </Button>
      </div>
    </section>
  );
}
