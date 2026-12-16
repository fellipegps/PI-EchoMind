"use client";

import { useMemo, useRef, useState } from "react";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { CalendarIcon, CalendarDays, GraduationCap, Loader2, MapPin, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { toast } from "sonner";

import type { CompanyEvent } from "@/lib/api";
import { cn } from "@/lib/utils";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { EVENT_DESCRIPTION_MAX_LENGTH, EVENT_TYPE_MAX_LENGTH, EVENT_TYPES, eventTypeLabel } from "./constants";
import type { EventFormState } from "./types";
import { EventTypeCombobox } from "./event-type-combobox";
import { useEvents } from "./use-events";
import knowledge from "../base-de-conhecimento/knowledge-base.module.css";
import styles from "./events.module.css";

const EMPTY_FORM: EventFormState = {
  title: "",
  period: undefined,
  event_type: "Outro",
  course: "Geral",
  description: "",
  location: "",
  image_url: "",
  link_url: "",
};

function parseEventDate(value: string) {
  return new Date(`${value}T12:00:00`);
}

function formatPeriod(start: string, end: string) {
  const first = format(parseEventDate(start), "dd/MM/yyyy", { locale: ptBR });
  if (start === end) return first;
  return `${first} – ${format(parseEventDate(end), "dd/MM/yyyy", { locale: ptBR })}`;
}

function isValidExternalUrl(value: string, protocols: string[]) {
  if (!value) return true;
  if (/\s|[\u0000-\u001f\u007f]/.test(value)) return false;
  try {
    const url = new URL(value);
    return protocols.includes(url.protocol) && Boolean(url.hostname) && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function EventsManager() {
  const { events, courses, loading, saving, saveEvent, deleteEvent, createCourse } = useEvents();
  const searchInput = useRef<HTMLInputElement | null>(null);
  const formTrigger = useRef<HTMLElement | null>(null);
  const deleteTrigger = useRef<HTMLButtonElement | null>(null);
  const [search, setSearch] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<CompanyEvent | null>(null);
  const [deleting, setDeleting] = useState<CompanyEvent | null>(null);
  const [form, setForm] = useState<EventFormState>(EMPTY_FORM);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [creatingCourse, setCreatingCourse] = useState(false);
  const [newCourseName, setNewCourseName] = useState("");
  const [creatingType, setCreatingType] = useState(false);
  const [newTypeName, setNewTypeName] = useState("");
  const [createdTypes, setCreatedTypes] = useState<string[]>([]);

  const typeOptions = useMemo(() => {
    const options: string[] = [];
    const seen = new Set<string>();
    const add = (label: string) => {
      const key = label.toLocaleLowerCase("pt-BR");
      if (!label || seen.has(key)) return;
      seen.add(key);
      options.push(label);
    };
    EVENT_TYPES.forEach((type) => add(type.label));
    [...events.map((event) => eventTypeLabel(event.event_type)), ...createdTypes]
      .sort((a, b) => a.localeCompare(b, "pt-BR"))
      .forEach(add);
    return options;
  }, [events, createdTypes]);

  const filteredEvents = useMemo(() => {
    const term = search.trim().toLocaleLowerCase("pt-BR");
    if (!term) return events;
    return events.filter((event) =>
      [event.title, eventTypeLabel(event.event_type), event.course, event.location]
        .join(" ")
        .toLocaleLowerCase("pt-BR")
        .includes(term)
    );
  }, [events, search]);

  const openForm = (event?: CompanyEvent) => {
    formTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setEditing(event ?? null);
    setPreviewFailed(false);
    setCreatingCourse(false);
    setNewCourseName("");
    setCreatingType(false);
    setNewTypeName("");
    setForm(
      event
        ? {
            title: event.title,
            period: {
              from: parseEventDate(event.event_date),
              to: parseEventDate(event.event_end_date),
            },
            event_type: eventTypeLabel(event.event_type),
            course: event.course,
            description: event.description ?? "",
            location: event.location,
            image_url: event.image_url ?? "",
            link_url: event.link_url ?? "",
          }
        : EMPTY_FORM
    );
    setDialogOpen(true);
  };

  const handleSave = async () => {
    if (!form.title.trim() || !form.period?.from || !form.location.trim() || !form.course.trim()) {
      toast.error("Preencha título, período, curso e local.");
      return;
    }
    if (form.event_type.trim().length < 2) {
      toast.error("Informe o tipo do evento com pelo menos 2 caracteres.");
      return;
    }
    if (!isValidExternalUrl(form.image_url.trim(), ["https:"])) {
      toast.error("A URL da imagem deve ser um endereço https válido.");
      return;
    }
    if (!isValidExternalUrl(form.link_url.trim(), ["http:", "https:"])) {
      toast.error("O link relacionado deve ser um endereço http ou https válido.");
      return;
    }
    if (await saveEvent(form, editing?.id ?? null)) setDialogOpen(false);
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    if (await deleteEvent(deleting.id)) setDeleting(null);
  };

  const handleCreateCourse = async () => {
    const name = newCourseName.trim();
    if (name.length < 2) {
      toast.error("Informe um nome de curso com pelo menos 2 caracteres.");
      return;
    }
    const course = await createCourse(name);
    if (!course) return;
    setForm((current) => ({ ...current, course: course.name }));
    setNewCourseName("");
    setCreatingCourse(false);
  };

  const handleCreateType = () => {
    const name = newTypeName.trim().replace(/\s+/g, " ");
    if (name.length < 2) {
      toast.error("Informe um nome de tipo com pelo menos 2 caracteres.");
      return;
    }
    const existing = typeOptions.find((option) => option.toLocaleLowerCase("pt-BR") === name.toLocaleLowerCase("pt-BR"));
    if (!existing) setCreatedTypes((current) => [...current, name]);
    setForm((current) => ({ ...current, event_type: existing ?? name }));
    setNewTypeName("");
    setCreatingType(false);
  };

  const selectedPeriod = form.period?.from
    ? form.period.to
      ? `${format(form.period.from, "dd/MM/yyyy")} – ${format(form.period.to, "dd/MM/yyyy")}`
      : format(form.period.from, "dd/MM/yyyy")
    : "Selecione o período";

  return (
    <section aria-label="Gestão de eventos" className={`${knowledge.section} ${styles.manager}`}>
      <div className={knowledge.sectionHeader}>
        <div className={knowledge.search}>
          <Label htmlFor="events-search">Pesquisar eventos</Label>
          <div className="relative">
            <Search aria-hidden="true" className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input ref={searchInput} id="events-search" value={search} onChange={(event) => setSearch(event.target.value)}
              placeholder="Pesquisar por título, curso, tipo ou local..." className="pl-10" />
          </div>
        </div>
        <Button onClick={() => openForm()}><Plus aria-hidden="true" /> Novo evento</Button>
      </div>

      <Card className={knowledge.faqListCard}>
        <CardContent className="min-w-0 p-0">
          {loading ? (
            <div role="status" aria-label="Carregando eventos" className={styles.message}>
              <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
              Carregando eventos...
            </div>
          ) : filteredEvents.length === 0 ? (
            <div role="status" className={styles.message}>
              <CalendarDays aria-hidden="true" className={styles.emptyIcon} />
              <p>Nenhum evento encontrado.</p>
              {search.trim() && <p className="text-sm font-normal">Tente outro título, curso, tipo ou local.</p>}
            </div>
          ) : (
            <ul aria-label="Eventos cadastrados" className={knowledge.faqList}>
              {filteredEvents.map((event) => (
                <li key={event.id} className={knowledge.faqRow}>
                  <article aria-labelledby={`event-heading-${event.id}`} className={styles.event}>
                    <div className={styles.summary}>
                      {event.image_url && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={event.image_url} alt="" className={styles.cover} />
                      )}
                      <div className={styles.details}>
                        <h2 id={`event-heading-${event.id}`}>{event.title}</h2>
                        <dl className={styles.metadata}>
                          <div>
                            <dt><CalendarDays aria-hidden="true" />Período</dt>
                            <dd>{formatPeriod(event.event_date, event.event_end_date)}</dd>
                          </div>
                          <div>
                            <dt><GraduationCap aria-hidden="true" />Curso</dt>
                            <dd>{event.course}</dd>
                          </div>
                          <div>
                            <dt><MapPin aria-hidden="true" />Local</dt>
                            <dd>{event.location}</dd>
                          </div>
                        </dl>
                      </div>
                    </div>
                    <div className={knowledge.faqActions}>
                      <Badge variant="secondary" className="max-w-full whitespace-normal">
                        {eventTypeLabel(event.event_type)}
                      </Badge>
                      <div className="flex gap-2">
                        <Button variant="outline" size="icon" onClick={() => openForm(event)} aria-label={`Editar ${event.title}`}>
                          <Pencil aria-hidden="true" />
                        </Button>
                        <Button variant="outline" size="icon" className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                          onClick={(click) => { deleteTrigger.current = click.currentTarget; setDeleting(event); }}
                          aria-label={`Excluir ${event.title}`}>
                          <Trash2 aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  </article>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent showCloseButton={false} className={`${knowledge.dialog} ${styles.editor}`}
          onCloseAutoFocus={(event) => { event.preventDefault(); formTrigger.current?.focus(); }}>
          <DialogHeader className="min-w-0 pr-12 text-left">
            <DialogTitle>{editing ? "Editar evento" : "Novo evento"}</DialogTitle>
            <DialogDescription>Informe o período e os dados exibidos no portal público.</DialogDescription>
          </DialogHeader>
          <div className={`${knowledge.dialogForm} sm:grid-cols-2 [&>div]:min-w-0`}
            onFocusCapture={(event) => {
              if (event.target instanceof HTMLElement && event.currentTarget.contains(event.target)) {
                event.target.scrollIntoView?.({ block: "nearest", inline: "nearest" });
              }
            }}>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="event-title">Título</Label>
              <Input id="event-title" value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="Ex: Workshop de Design" />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="event-period">Período</Label>
              <Popover>
                <PopoverTrigger asChild>
                  <Button id="event-period" aria-label={`Período: ${selectedPeriod}`} aria-describedby="event-period-hint" variant="outline" className={cn("h-auto min-h-11 w-full justify-start whitespace-normal text-left font-normal", !form.period?.from && "text-muted-foreground")}>
                    <CalendarIcon aria-hidden="true" className="shrink-0" /> {selectedPeriod}
                  </Button>
                </PopoverTrigger>
                <PopoverContent aria-label="Selecionar período" className={`${knowledge.palette} ${styles.calendar}`} align="start" collisionPadding={16}>
                  <Calendar className="[--cell-size:min(2.75rem,calc((100vw-4rem)/7))]" labels={{ labelNext: () => "Próximo mês", labelPrevious: () => "Mês anterior" }}
                    defaultMonth={form.period?.from} mode="range" locale={ptBR} selected={form.period}
                    onSelect={(period) => setForm({ ...form, period })} numberOfMonths={1} />
                </PopoverContent>
              </Popover>
              <p id="event-period-hint" className="text-xs text-muted-foreground">Para um evento de um dia, selecione apenas uma data.</p>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="event-type">Tipo</Label>
              <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
                <EventTypeCombobox id="event-type" value={form.event_type} options={typeOptions}
                  onChange={(event_type) => setForm((current) => ({ ...current, event_type }))}
                  placeholder="Ex: Palestra ou Bolsa de estudos" maxLength={EVENT_TYPE_MAX_LENGTH} describedBy="event-type-hint"
                  contentClassName={`${knowledge.palette} ${styles.options}`} />
                <Button type="button" variant="outline" onClick={() => setCreatingType((current) => !current)} aria-expanded={creatingType} aria-controls="new-type-panel">
                  <Plus aria-hidden="true" /> Criar tipo
                </Button>
              </div>
              <p id="event-type-hint" className="text-xs text-muted-foreground">Escolha um tipo da lista ou digite um novo. Tipos novos ficam salvos com o evento.</p>
              {creatingType && (
                <div id="new-type-panel" className="space-y-2 rounded-lg border bg-muted p-4">
                  <Label htmlFor="new-event-type">Nome do novo tipo</Label>
                  <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
                    <Input
                      id="new-event-type"
                      value={newTypeName}
                      onChange={(event) => setNewTypeName(event.target.value)}
                      placeholder="Ex: Bolsa de estudos"
                      maxLength={EVENT_TYPE_MAX_LENGTH}
                    />
                    <Button type="button" onClick={handleCreateType}>Adicionar</Button>
                  </div>
                </div>
              )}
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="event-location">Local</Label>
              <Input id="event-location" value={form.location} onChange={(event) => setForm({ ...form, location: event.target.value })} placeholder="Ex: Auditório do Bloco F" maxLength={300} />
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="event-course">Curso relacionado</Label>
              <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
                <Select value={form.course} onValueChange={(course) => setForm({ ...form, course })}>
                  <SelectTrigger id="event-course" className="w-full min-w-0 flex-1"><SelectValue /></SelectTrigger>
                  <SelectContent position="popper" className={`${knowledge.palette} ${styles.options}`}>
                    {courses.map((course) => <SelectItem key={course.id} value={course.name} className="whitespace-normal [overflow-wrap:anywhere]">{course.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <Button type="button" variant="outline" onClick={() => setCreatingCourse((current) => !current)} aria-expanded={creatingCourse} aria-controls="new-course-panel">
                  <Plus aria-hidden="true" /> Criar curso
                </Button>
              </div>
              {creatingCourse && (
                <div id="new-course-panel" className="space-y-2 rounded-lg border bg-muted p-4">
                  <Label htmlFor="new-event-course">Nome do novo curso</Label>
                  <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
                    <Input
                      id="new-event-course"
                      value={newCourseName}
                      onChange={(event) => setNewCourseName(event.target.value)}
                      placeholder="Ex: Engenharia Civil"
                      maxLength={200}
                    />
                    <Button type="button" onClick={() => void handleCreateCourse()} disabled={saving}>Adicionar</Button>
                  </div>
                </div>
              )}
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="event-description">Descrição</Label>
              <Textarea id="event-description" value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="Detalhes do evento..." rows={3} maxLength={EVENT_DESCRIPTION_MAX_LENGTH} aria-describedby="event-description-count" className="max-h-48 min-h-24 resize-none overflow-y-auto [field-sizing:fixed]" />
              <p id="event-description-count" className={`text-right text-xs tabular-nums ${form.description.length >= EVENT_DESCRIPTION_MAX_LENGTH ? "text-destructive" : "text-muted-foreground"}`}>
                {form.description.length.toLocaleString("pt-BR")}/{EVENT_DESCRIPTION_MAX_LENGTH.toLocaleString("pt-BR")} caracteres
              </p>
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="event-image-url">URL da imagem de capa</Label>
              <Input id="event-image-url" type="url" value={form.image_url} onChange={(event) => { setForm({ ...form, image_url: event.target.value }); setPreviewFailed(false); }} placeholder="https://exemplo.com/capa.webp" aria-describedby="event-image-hint" />
              <p id="event-image-hint" className="text-xs text-muted-foreground [overflow-wrap:anywhere]">Use o endereço direto de uma imagem (https), por exemplo terminando em .jpg, .png ou .webp. Links de Google Drive e Instagram costumam não funcionar.</p>
              {form.image_url.trim() && isValidExternalUrl(form.image_url.trim(), ["https:"]) && !previewFailed && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={form.image_url.trim()} alt="Prévia da capa do evento" className="max-h-44 w-full rounded-md border object-cover" onError={() => setPreviewFailed(true)} />
              )}
              {previewFailed && <p className="rounded-sm border border-warning bg-card p-3 text-sm text-foreground" role="alert">Não foi possível carregar esta imagem</p>}
            </div>
            <div className="space-y-2 sm:col-span-2">
              <Label htmlFor="event-link-url">Link relacionado</Label>
              <Input id="event-link-url" type="url" value={form.link_url} onChange={(event) => setForm({ ...form, link_url: event.target.value })} placeholder="https://exemplo.com/inscricoes" />
            </div>
          </div>
          <DialogFooter className="flex-col gap-2 border-t pt-4 sm:flex-row">
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancelar</Button>
            <Button onClick={() => void handleSave()} disabled={saving} aria-busy={saving}>
              {saving && <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" />}
              {saving ? "Salvando..." : "Salvar"}
            </Button>
          </DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost" size="icon" aria-label="Fechar formulário de evento" className="absolute top-3 right-3 md:top-5 md:right-5">
              <X aria-hidden="true" />
            </Button>
          </DialogClose>
        </DialogContent>
      </Dialog>

      <AlertDialog open={Boolean(deleting)} onOpenChange={(open) => { if (!open) setDeleting(null); }}>
        <AlertDialogContent className={`${knowledge.dialog} ${styles.confirm}`}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (deleteTrigger.current?.isConnected) deleteTrigger.current.focus();
            else searchInput.current?.focus();
          }}>
          <AlertDialogHeader className="text-left">
            <AlertDialogTitle>Excluir evento?</AlertDialogTitle>
            <AlertDialogDescription tabIndex={0} aria-label="Efeito da exclusão" className="max-h-[40dvh] overflow-y-auto rounded-sm [overflow-wrap:anywhere] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">O evento “{deleting?.title}” será removido permanentemente.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-col gap-2 sm:flex-row sm:space-x-0">
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive" onClick={() => void confirmDelete()}>Excluir</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
