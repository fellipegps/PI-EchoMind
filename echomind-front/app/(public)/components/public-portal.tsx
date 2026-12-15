"use client";

import { FormEvent, useEffect, useRef, useState } from "react";
import {
  Sparkles,
} from "lucide-react";

import { publicPortalApi, streamPublicChat, submitPublicFeedback, submitPublicUnanswered } from "@/lib/api";
import type { ChatTurn, PublicEvent, PublicFaq } from "@/lib/api";
import { geoCampusApi } from "@/lib/geocampus-api";

import { PublicCampusNavigator, type PublicMapResult } from "./public-campus-navigator";
import { PortalSectionHeading, PortalShell, type PortalTabId as TabId } from "./public-portal-shell";
import styles from "./public-portal.module.css";

import { ChatAuxiliary, PublicChat, type ChatMessage } from "./public-chat";
import { PublicEvents } from "./public-events";

const INITIAL_MESSAGE: ChatMessage = {
  id: 1,
  role: "assistant",
  content: "Olá! Sou o assistente acadêmico. Como posso ajudar você hoje?",
};

type PublicPortalProps = {
  publicSlug?: string;
  initialTab?: TabId;
};

export function PublicPortal({ publicSlug = "", initialTab = "chat" }: PublicPortalProps) {
  const [selectedTab, setSelectedTab] = useState<TabId>(initialTab);
  const [campusMap, setCampusMap] = useState<PublicMapResult | null>(null);
  const [placesDirectory, setPlacesDirectory] = useState<HTMLDivElement | null>(null);
  const normalizedSlug = publicSlug.trim();
  const privacyHref = `/p/${encodeURIComponent(normalizedSlug)}/privacidade`;
  const [companyName, setCompanyName] = useState("Portal Acadêmico");
  const [faqs, setFaqs] = useState<PublicFaq[]>([]);
  const [events, setEvents] = useState<PublicEvent[]>([]);
  const [eventsLoading, setEventsLoading] = useState(Boolean(normalizedSlug));
  const [eventsError, setEventsError] = useState("");
  const [portalLoading, setPortalLoading] = useState(Boolean(normalizedSlug));
  const [portalError, setPortalError] = useState(
    normalizedSlug ? "" : "Link inválido. Solicite à instituição o endereço correto do portal."
  );
  const [messages, setMessages] = useState<ChatMessage[]>([INITIAL_MESSAGE]);
  const [input, setInput] = useState("");
  const [chatError, setChatError] = useState("");
  const [sending, setSending] = useState(false);
  const [waitingForFirstToken, setWaitingForFirstToken] = useState(false);
  const nextMessageId = useRef(2);
  const firstToken = useRef(true);
  const submittingHandoffs = useRef(new Set<number>());
  const submittingFeedback = useRef(new Set<number>());
  const chatScroll = useRef<HTMLDivElement>(null);

  const currentMap = campusMap?.slug === normalizedSlug ? campusMap : null;
  // Sem campus ativo publicado, a aba Locais some; se a consulta falhar, ela fica para mostrar o erro.
  const hasPlaces = !currentMap?.data || currentMap.data.campuses.some((campus) => campus.active);
  const activeTab: TabId = selectedTab === "locais" && !hasPlaces ? "chat" : selectedTab;

  useEffect(() => {
    if (!normalizedSlug) return;
    let cancelled = false;
    geoCampusApi
      .publicMap(normalizedSlug)
      .then((data) => { if (!cancelled) setCampusMap({ slug: normalizedSlug, data }); })
      .catch(() => { if (!cancelled) setCampusMap({ slug: normalizedSlug, data: null }); });
    return () => { cancelled = true; };
  }, [normalizedSlug]);

  useEffect(() => {
    if (!normalizedSlug) return;
    publicPortalApi
      .listFaqs(normalizedSlug)
      .then((items) => setFaqs(items.slice(0, 4)))
      .catch(() => setFaqs([]));
    publicPortalApi
      .listEvents(normalizedSlug)
      .then(setEvents)
      .catch(() => {
        setEvents([]);
        setEventsError("Não foi possível carregar os eventos agora.");
      })
      .finally(() => setEventsLoading(false));
    publicPortalApi
      .getInstitution(normalizedSlug)
      .then((institution) => {
        setCompanyName(institution.company_name || "Portal Acadêmico");
      })
      .catch(() => {
        setCompanyName("Portal Acadêmico");
        setPortalError("Instituição não encontrada. Verifique o endereço e tente novamente.");
      })
      .finally(() => setPortalLoading(false));
  }, [normalizedSlug]);

  useEffect(() => {
    if (chatScroll.current) {
      chatScroll.current.scrollTop = chatScroll.current.scrollHeight;
    }
  }, [messages, sending]);

  const appendMessage = (role: ChatMessage["role"], content: string) => {
    const id = nextMessageId.current++;
    setMessages((current) => [...current, { id, role, content }]);
    return id;
  };

  const sendQuestion = async (suggestedQuestion?: string) => {
    const question = (suggestedQuestion ?? input).trim();
    if (!question || sending || portalLoading) return;
    if (!normalizedSlug || portalError) {
      setChatError("Link inválido. Solicite à instituição o endereço correto do portal.");
      return;
    }

    // Trocas anteriores (sem a saudação) ajudam a IA com perguntas de seguimento.
    const history: ChatTurn[] = messages
      .filter((message) => message.id !== INITIAL_MESSAGE.id && message.content.trim())
      .map((message) => ({ role: message.role, content: message.content }));

    setInput("");
    setChatError("");
    setSending(true);
    setWaitingForFirstToken(true);
    firstToken.current = true;
    appendMessage("user", question);
    let assistantMessageId: number | undefined;

    await streamPublicChat(
      question,
      normalizedSlug,
      (token) => {
        if (!token) return;
        if (firstToken.current) {
          firstToken.current = false;
          setWaitingForFirstToken(false);
          assistantMessageId = appendMessage("assistant", token);
          return;
        }
        setMessages((current) => {
          const updated = [...current];
          const last = updated.at(-1);
          if (last?.role === "assistant") {
            updated[updated.length - 1] = { ...last, content: last.content + token };
          }
          return updated;
        });
      },
      (completion) => {
        setSending(false);
        setWaitingForFirstToken(false);
        if (completion?.places && assistantMessageId !== undefined) {
          setMessages(current => current.map(message => message.id === assistantMessageId ? { ...message, places: true } : message));
        }
        if (completion?.unanswered_token && assistantMessageId !== undefined) {
          const token = completion.unanswered_token;
          setMessages(current => current.map(message => message.id === assistantMessageId
            ? { ...message, handoff: { token, status: "offered" } } : message));
        } else if (completion?.feedback_token && assistantMessageId !== undefined) {
          // Respostas sem informação já oferecem o encaminhamento; as demais podem ser avaliadas.
          const token = completion.feedback_token;
          setMessages(current => current.map(message => message.id === assistantMessageId
            ? { ...message, feedback: { token, status: "idle" } } : message));
        }
      },
      () => {
        setSending(false);
        setWaitingForFirstToken(false);
        setChatError("Não foi possível obter uma resposta agora. Tente novamente em instantes.");
      },
      history,
    );
  };

  const changeHandoff = (id: number, update: Partial<NonNullable<ChatMessage["handoff"]>>) => {
    setMessages(current => current.map(message => message.id === id && message.handoff
      ? { ...message, handoff: { ...message.handoff, ...update } } : message));
  };

  const sendHandoff = async (id: number) => {
    const handoff = messages.find(message => message.id === id)?.handoff;
    if (!handoff || handoff.status !== "offered" || submittingHandoffs.current.has(id)) return;
    submittingHandoffs.current.add(id);
    changeHandoff(id, { status: "sending", error: undefined });
    try {
      await submitPublicUnanswered(normalizedSlug, handoff.token);
      changeHandoff(id, { status: "sent", token: "" });
    } catch {
      changeHandoff(id, { status: "offered", error: "Não foi possível encaminhar a pergunta. Tente novamente. Se o prazo expirou, faça a pergunta novamente." });
    } finally { submittingHandoffs.current.delete(id); }
  };

  const changeFeedback = (id: number, update: Partial<NonNullable<ChatMessage["feedback"]>>) => {
    setMessages(current => current.map(message => message.id === id && message.feedback
      ? { ...message, feedback: { ...message.feedback, ...update } } : message));
  };

  const sendFeedback = async (id: number, helpful: boolean) => {
    const feedback = messages.find(message => message.id === id)?.feedback;
    if (!feedback || feedback.status !== "idle" || submittingFeedback.current.has(id)) return;
    submittingFeedback.current.add(id);
    changeFeedback(id, { status: "sending", helpful, error: undefined });
    try {
      await submitPublicFeedback(normalizedSlug, feedback.token, helpful);
      changeFeedback(id, { status: "sent", token: "" });
    } catch {
      changeFeedback(id, { status: "idle", error: "Não foi possível registrar a avaliação. Tente novamente." });
    } finally { submittingFeedback.current.delete(id); }
  };

  const submitChat = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void sendQuestion();
  };

  return (
    <div>
      <PortalShell activeTab={activeTab} onTabChange={setSelectedTab} companyName={companyName} privacyHref={privacyHref}
        hiddenTabs={hasPlaces ? undefined : ["locais"]}
        placesDirectoryRef={setPlacesDirectory}
        auxiliary={<ChatAuxiliary faqs={faqs} events={events} eventsLoading={eventsLoading} eventsError={eventsError}
          disabled={sending || portalLoading || Boolean(portalError)} onQuestion={(question) => void sendQuestion(question)}
          onEvents={() => setSelectedTab("eventos")} />}>
          {activeTab === "chat" && (
            <section className={styles.panel} aria-labelledby="chat-title">
              <PortalSectionHeading id="chat-title" eyebrow="Atendimento digital" title="Como podemos ajudar?" icon={<Sparkles className="size-5" />} />

              <PublicChat messages={messages} scrollRef={chatScroll} input={input} onInput={setInput}
                onSubmit={submitChat} onQuestion={(question) => void sendQuestion(question)} faqs={faqs}
                sending={sending} waitingForFirstToken={waitingForFirstToken}
                blocked={sending || portalLoading || Boolean(portalError)} portalLoading={portalLoading}
                portalError={portalError} chatError={chatError}
                onHandoff={id => void sendHandoff(id)}
                onDeclineHandoff={id => changeHandoff(id, { status: "declined", token: "", error: undefined })}
                onFeedback={(id, helpful) => void sendFeedback(id, helpful)}
                onPlaces={hasPlaces ? () => setSelectedTab("locais") : undefined} />
            </section>
          )}

          {activeTab === "eventos" && (
            <section className={styles.panel} aria-labelledby="events-title">
              <PortalSectionHeading id="events-title" eyebrow="Agenda" title="Próximos eventos" description="Atividades para aprender, conectar e participar." />
              <PublicEvents events={events} loading={eventsLoading} error={eventsError} />
            </section>
          )}

          {activeTab === "locais" && (
            <section className={styles.mapPanel} aria-labelledby="places-title">
              <h2 id="places-title" className="sr-only">Locais do campus</h2>

              <PublicCampusNavigator publicSlug={normalizedSlug} directoryTarget={placesDirectory}
                map={normalizedSlug ? currentMap : undefined} />
            </section>
          )}
      </PortalShell>
    </div>
  );
}
