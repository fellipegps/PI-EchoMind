import type { FormEvent, Ref } from "react";
import { Loader2, MapPinPlus, Pencil, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import styles from "./campi.module.css";

export const emptyPointForm = { name: "", description: "", lat: "", lng: "", active: true };

type PointFormProps = {
  headingRef: Ref<HTMLHeadingElement>;
  editing: boolean;
  saving: boolean;
  value: typeof emptyPointForm;
  onChange: (value: typeof emptyPointForm) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
};

export function CampusPointForm({ headingRef, editing, saving, value, onChange, onSubmit, onCancel }: PointFormProps) {
  const Icon = editing ? Pencil : MapPinPlus;
  return (
    <form onSubmit={onSubmit} className={styles.editor}>
      <div>
        <h2 ref={headingRef} tabIndex={-1} className="flex items-center gap-2 font-semibold">
          <Icon aria-hidden="true" className="size-5 text-primary" />{editing ? "Editar ponto" : "Novo ponto"}
        </h2>
        <p id="geo-map-instructions">Clique no mapa ou arraste o marcador para ajustar a posição.</p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="point-name">Nome</Label>
        <Input id="point-name" required minLength={2} maxLength={200} value={value.name}
          disabled={saving} onChange={(event) => onChange({ ...value, name: event.target.value })} />
      </div>
      <div className="space-y-2">
        <Label htmlFor="point-description">Descrição</Label>
        <Textarea id="point-description" maxLength={2000} value={value.description}
          disabled={saving} onChange={(event) => onChange({ ...value, description: event.target.value })} />
      </div>
      <div className={styles.coordinates}>
        <div className="space-y-2">
          <Label htmlFor="point-lat">Latitude</Label>
          <Input id="point-lat" type="number" step="any" min={-90} max={90} value={value.lat}
            disabled={saving} onChange={(event) => onChange({ ...value, lat: event.target.value })} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="point-lng">Longitude</Label>
          <Input id="point-lng" type="number" step="any" min={-180} max={180} value={value.lng}
            disabled={saving} onChange={(event) => onChange({ ...value, lng: event.target.value })} />
        </div>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={value.active} disabled={saving}
          onChange={(event) => onChange({ ...value, active: event.target.checked })} />
        Visível no mapa público
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={saving}>
          {saving ? <Loader2 className="animate-spin" /> : <Save aria-hidden="true" />}Salvar ponto
        </Button>
        <Button type="button" variant="outline" onClick={onCancel} disabled={saving}>Cancelar</Button>
      </div>
    </form>
  );
}
