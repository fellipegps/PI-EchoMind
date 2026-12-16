import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CalendarDays, CalendarRange, ChevronLeft, ChevronRight, ExternalLink, GraduationCap, MapPin } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import type { PublicEvent } from "@/lib/api";
import { eventTypeLabel as baseEventTypeLabel } from "../../(admin)/eventos/constants";
import styles from "./public-events.module.css";

const PAGE_SIZE = 6;
const periods = ["Todos", "Hoje", "Esta semana", "Futuros"] as const;
type Period = (typeof periods)[number];

// A API envia datas civis (AAAA-MM-DD), com o último dia incluído.
const calendar = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
});

function currentDay() {
  return calendar.format(new Date());
}

function groupEvents(events: PublicEvent[], today: string) {
  const sunday = new Date(`${today}T00:00:00Z`);
  sunday.setUTCDate(sunday.getUTCDate() + (7 - sunday.getUTCDay()) % 7);
  const endOfWeek = sunday.toISOString().slice(0, 10);
  const upcoming = events.filter((item) => item.event_end_date >= today)
    .sort((a, b) => a.event_date.localeCompare(b.event_date));
  const groups: Record<Period, PublicEvent[]> = {
    Todos: upcoming, Hoje: [], "Esta semana": [], Futuros: [],
  };
  for (const item of upcoming) {
    if (item.event_date <= today) groups.Hoje.push(item);
    else if (item.event_date <= endOfWeek) groups["Esta semana"].push(item);
    else groups.Futuros.push(item);
  }
  return groups;
}

function eventDateParts(eventDate: string) {
  const [year, month, day] = eventDate.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return {
    day,
    year,
    month: new Intl.DateTimeFormat("pt-BR", {
      month: "long",
      timeZone: "UTC",
    }).format(date).replace(".", ""),
  };
}

function capitalize(value: string) {
  return value.charAt(0).toLocaleUpperCase("pt-BR") + value.slice(1);
}

export function formatEventPeriod(startDate: string, endDate: string) {
  const start = eventDateParts(startDate);
  const end = eventDateParts(endDate);
  const startMonth = capitalize(start.month);
  const endMonth = capitalize(end.month);
  if (startDate === endDate) return `${start.day} de ${startMonth} de ${start.year}`;
  if (start.month === end.month && start.year === end.year) {
    return `${start.day} a ${end.day} de ${startMonth} de ${start.year}`;
  }
  if (start.year === end.year) {
    return `${start.day} de ${startMonth} a ${end.day} de ${endMonth} de ${start.year}`;
  }
  return `${start.day} de ${startMonth} de ${start.year} a ${end.day} de ${endMonth} de ${end.year}`;
}

export function safeEventUrl(value: string | null, protocols: string[]) {
  if (!value || /\s|[\u0000-\u001f\u007f]/.test(value)) return null;
  try {
    const url = new URL(value);
    return protocols.includes(url.protocol) && url.hostname && !url.username && !url.password
      ? value
      : null;
  } catch {
    return null;
  }
}

export function eventTypeLabel(value: string) {
  return value ? baseEventTypeLabel(value) : undefined;
}

export function publicEventHref(publicSlug: string, id: string) {
  return `/p/${encodeURIComponent(publicSlug)}/eventos/${encodeURIComponent(id)}`;
}

/** Card da agenda: a descrição fica na página do evento, aberta pelo título. */
export function EventCard({ event, href }: { event: PublicEvent; href?: string }) {
  const [imageFailed, setImageFailed] = useState(false);
  const period = formatEventPeriod(event.event_date, event.event_end_date);
  const imageUrl = safeEventUrl(event.image_url, ["https:"]);
  const linkUrl = safeEventUrl(event.link_url, ["http:", "https:"]);

  const type = eventTypeLabel(event.event_type);

  return (
    <article aria-label={event.title} className={styles.card} data-clickable={Boolean(href) || undefined}>
      {imageUrl && !imageFailed && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={imageUrl} alt={event.title} loading="lazy" referrerPolicy="no-referrer"
          onError={() => setImageFailed(true)} className={styles.cover} />
      )}
      <div className={styles.body}>
        <header>
          {type && <p className={styles.type}>{type}</p>}
          <h3>{href ? <Link href={href} className={styles.titleLink}>{event.title}</Link> : event.title}</h3>
        </header>
        <dl className={styles.details}>
          {[
            { label: "Data", value: period, icon: CalendarDays },
            { label: "Curso", value: event.course, icon: GraduationCap },
            { label: "Local", value: event.location, icon: MapPin },
          ].map(({ label, value, icon: Icon }) => value && (
            <div key={label}>
              <dt><Icon aria-hidden="true" />{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {linkUrl && (
          <a href={linkUrl} target="_blank" rel="noopener noreferrer" className={styles.link}
            aria-label={linkUrl} title={linkUrl}>
            <span>{new URL(linkUrl).hostname}</span>
            <ExternalLink aria-hidden="true" size={16} />
          </a>
        )}
      </div>
    </article>
  );
}

export function EventSummary({ event }: { event: PublicEvent }) {
  return (
    <li className="flex min-w-0 items-start gap-3 border-t border-border pt-4">
      <CalendarDays aria-hidden="true" className="mt-1 size-5 shrink-0 text-primary" />
      <div className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
        <p className="text-sm leading-5 font-medium">{event.title}</p>
        <p className="text-xs leading-4 text-muted-foreground">{formatEventPeriod(event.event_date, event.event_end_date)}</p>
        <p className="text-xs leading-4 text-muted-foreground">{event.location}</p>
      </div>
    </li>
  );
}

export function PublicEvents({ companyName, events, loading, error, publicSlug }: {
  companyName?: string;
  /** Sem ele (prévia do painel), os cards não abrem a página do evento. */
  publicSlug?: string;
  events: PublicEvent[];
  loading: boolean;
  error: string;
}) {
  const [today, setToday] = useState(currentDay);
  const [period, setPeriod] = useState<Period>("Todos");
  const [page, setPage] = useState(1);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setToday(currentDay()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const groups = groupEvents(events, today);
  const results = groups[period];
  const pages = Math.ceil(results.length / PAGE_SIZE);
  const current = Math.min(page, Math.max(1, pages));
  const start = (current - 1) * PAGE_SIZE;

  function changePage(next: number) {
    setPage(next);
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: "start" });
  }

  return (
    <section className={styles.agenda} aria-labelledby="events-title">
      <header className={styles.header}>
        <div className={styles.title}>
          <CalendarRange aria-hidden="true" />
          <div>
            {companyName && <p>{companyName}</p>}
            <h2 id="events-title" ref={heading} tabIndex={-1}>Próximos eventos</h2>
          </div>
        </div>
        {!loading && !error && (
          <div className={styles.filters} role="group" aria-label="Período dos eventos">
            {periods.map((label) => (
              <button key={label} type="button" aria-pressed={period === label}
                onClick={() => { setPeriod(label); setPage(1); }}>
                {label}<span aria-hidden="true">{groups[label].length}</span>
              </button>
            ))}
          </div>
        )}
      </header>

      {loading ? (
        <div role="status" className={styles.state}>
          <p>Carregando eventos...</p>
          <Skeleton className="h-2 w-48 motion-reduce:animate-none" />
        </div>
      ) : error ? (
        <p role="alert" className={styles.state}>{error}</p>
      ) : !results.length ? (
        <div className={styles.state} aria-live="polite">
          <CalendarDays aria-hidden="true" />
          <p>{groups.Todos.length ? "Nenhum evento neste período." : "Nenhum evento programado no momento."}</p>
          {groups.Todos.length > 0 && (
            <button type="button" onClick={() => { setPeriod("Todos"); setPage(1); }}>Ver todos os eventos</button>
          )}
        </div>
      ) : (
        <>
          <p className="sr-only" aria-live="polite">
            {period}. Exibindo {start + 1} a {Math.min(start + PAGE_SIZE, results.length)} de {results.length}.
          </p>
          <div className={styles.grid}>
            {results.slice(start, start + PAGE_SIZE).map((event) => (
              <EventCard event={event} key={event.id} href={publicSlug ? publicEventHref(publicSlug, event.id) : undefined} />
            ))}
          </div>
          {pages > 1 && (
            <nav aria-label="Paginação dos eventos" className={styles.pagination}>
              <button type="button" aria-label="Página anterior" disabled={current === 1}
                onClick={() => changePage(current - 1)}>
                <ChevronLeft aria-hidden="true" />
              </button>
              <span>Página {current} de {pages}</span>
              <button type="button" aria-label="Próxima página" disabled={current === pages}
                onClick={() => changePage(current + 1)}>
                <ChevronRight aria-hidden="true" />
              </button>
            </nav>
          )}
        </>
      )}
    </section>
  );
}
