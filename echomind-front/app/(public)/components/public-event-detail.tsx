"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, CalendarDays, ExternalLink, GraduationCap, MapPin } from "lucide-react";

import { publicPortalApi, type PublicEvent } from "@/lib/api";
import { FramedPage } from "@/components/framed-page";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { eventTypeLabel, formatEventPeriod, safeEventUrl } from "./public-events";

/** Página pública de um evento: o que o card da agenda resume, por inteiro. */
export function PublicEventDetail({ publicSlug, eventId }: { publicSlug: string; eventId: string }) {
  const [result, setResult] = useState<{ key: string; event: PublicEvent | null; failed: boolean }>();
  const [attempt, setAttempt] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);
  const requestKey = `${publicSlug}/${eventId}/${attempt}`;

  useEffect(() => {
    let cancelled = false;
    // A API pública só lista a agenda inteira; o evento é procurado nela.
    publicPortalApi.listEvents(publicSlug)
      .then((events) => {
        if (!cancelled) setResult({ key: requestKey, event: events.find(({ id }) => id === eventId) ?? null, failed: false });
      })
      .catch(() => { if (!cancelled) setResult({ key: requestKey, event: null, failed: true }); });
    return () => { cancelled = true; };
  }, [publicSlug, eventId, requestKey]);

  const loaded = result?.key === requestKey;
  const event = loaded ? result.event : null;
  const imageUrl = event && safeEventUrl(event.image_url, ["https:"]);
  const linkUrl = event && safeEventUrl(event.link_url, ["http:", "https:"]);
  const type = event && eventTypeLabel(event.event_type);

  return <FramedPage width="wide" fixedTopbar actions={<Link href={`/p/${encodeURIComponent(publicSlug)}?tab=eventos`}>
      <ArrowLeft aria-hidden="true" />Voltar aos eventos
    </Link>}>
    {!loaded ? <Card role="status" className="rounded-2xl p-6 shadow-none">Carregando informações do evento…</Card>
      : !event ? <Card className="gap-4 rounded-2xl p-6 shadow-none">
        <h1 className="text-2xl font-semibold">Evento indisponível</h1>
        <p role="alert" className="text-sm text-muted-foreground">
          {result.failed
            ? "Não foi possível carregar o evento agora. Tente novamente em instantes."
            : "Este evento não está mais na agenda da instituição. Confira os próximos eventos."}
        </p>
        {result.failed && <Button type="button" className="w-fit" onClick={() => setAttempt((value) => value + 1)}>Tentar novamente</Button>}
      </Card>
      : <article className="space-y-8">
        <header className="space-y-3">
          {type && <p className="text-sm font-semibold text-primary">{type}</p>}
          <h1 className="text-3xl leading-tight font-[650] tracking-[-0.7px]">{event.title}</h1>
        </header>
        <dl className="grid gap-4 border-y border-border py-6 sm:grid-cols-3">
          {[
            { label: "Data", value: formatEventPeriod(event.event_date, event.event_end_date), icon: CalendarDays },
            { label: "Curso", value: event.course, icon: GraduationCap },
            { label: "Local", value: event.location, icon: MapPin },
          ].map(({ label, value, icon: Icon }) => value && (
            <div key={label} className="min-w-0 space-y-1">
              <dt className="flex items-center gap-2 text-sm text-muted-foreground"><Icon aria-hidden="true" className="size-4 text-primary" />{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>
        {/* Como numa notícia: o cartaz à esquerda (1/3) e o texto ao lado, que continua
            em largura total abaixo dele quando é longo. No celular, empilhados. */}
        <div className="flow-root">
          {imageUrl && !imageFailed && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={imageUrl} alt={event.title} referrerPolicy="no-referrer" onError={() => setImageFailed(true)}
              className="mb-6 aspect-square w-full rounded-2xl border border-border bg-muted object-cover sm:float-left sm:mr-8 sm:mb-4 sm:w-1/3" />
          )}
          {event.description && (
            <section aria-labelledby="event-description-title" className="space-y-3">
              <h2 id="event-description-title" className="text-lg font-semibold tracking-tight">Sobre o evento</h2>
              <p className="whitespace-pre-wrap leading-relaxed">{event.description}</p>
            </section>
          )}
          {linkUrl && (
            <Button asChild className="mt-6 w-fit">
              <a href={linkUrl} target="_blank" rel="noopener noreferrer">
                Mais informações em {new URL(linkUrl).hostname}<ExternalLink aria-hidden="true" />
              </a>
            </Button>
          )}
        </div>
      </article>}
  </FramedPage>;
}
