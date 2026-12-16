import type { ComponentProps, FormEvent, ReactNode, RefObject } from "react";
import { Loader2, MapPin, PlaneTakeoff, Sparkles, ThumbsDown, ThumbsUp } from "lucide-react";
import Markdown from "react-markdown";

import { remarkLinkifyUrls } from "@/lib/chat-links";
import type { PublicFaq } from "@/lib/api";
import { PublicChatWelcome } from "./public-chat-welcome";
import styles from "./public-chat.module.css";

export type ChatMessage = {
  id: number; role: "assistant" | "user"; content: string;
  handoff?: { token: string; status: "offered" | "sending" | "sent" | "declined"; error?: string };
  feedback?: { token: string; status: "idle" | "sending" | "sent"; helpful?: boolean; error?: string };
  /** A resposta indicou a página Locais: mostra o atalho para a maquete 3D. */
  places?: boolean;
};

const remarkPlugins = [remarkLinkifyUrls];

const markdownComponents = {
  a: ({ children, href }: ComponentProps<"a">) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),
  pre: ({ children }: ComponentProps<"pre">) => (
    <pre role="region" aria-label="Código da resposta" tabIndex={0}
      className="outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card">
      {children}
    </pre>
  ),
};

export function ChatMessageRow({ role, children }: { role: ChatMessage["role"]; children: ReactNode }) {
  return (
    <article aria-label={role === "assistant" ? "Resposta do assistente" : "Sua pergunta"}
      className={role === "user" ? "flex min-w-0 justify-end" : "flex min-w-0 items-start gap-3"}>
      {role === "assistant" ? <span aria-hidden="true" className={styles.assistantMark}><Sparkles className="size-5" /></span> : null}
      <div className={role === "user"
        ? "min-w-0 max-w-[85%] rounded-2xl bg-card px-5 py-3 [overflow-wrap:anywhere]"
        : "min-w-0 max-w-full space-y-4 [overflow-wrap:anywhere]"}>
        {children}
      </div>
    </article>
  );
}

export function ChatComposer({ input, onInput, onSubmit, sending, blocked, agentInput }: {
  input: string;
  onInput: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  sending: boolean;
  blocked: boolean;
  agentInput?: RefObject<HTMLInputElement | null>;
}) {
  const inputId = agentInput ? "agent-message" : "portal-question";
  return (
    <form onSubmit={onSubmit} aria-busy={sending} className={styles.composer}>
      <label className="sr-only" htmlFor={inputId}>{agentInput ? "Mensagem para o agente" : "Digite sua pergunta"}</label>
      <input id={inputId} ref={agentInput} aria-describedby={agentInput ? "agent-status" : undefined}
        maxLength={agentInput ? undefined : 2000} value={input} onChange={(event) => onInput(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter" && event.shiftKey) event.preventDefault(); }}
        disabled={agentInput ? sending : blocked} autoComplete="off" enterKeyHint="send" />
      {!input && <span aria-hidden="true" className={styles.prompt}>Faça uma pergunta</span>}
      <button type="submit" aria-label={agentInput ? "Enviar mensagem" : "Enviar pergunta"} aria-busy={sending}
        disabled={blocked || !input.trim()}>
        {sending ? <Loader2 aria-hidden="true" className="animate-spin motion-reduce:animate-none" /> : <PlaneTakeoff aria-hidden="true" />}
      </button>
    </form>
  );
}

export function PublicChat({ messages, scrollRef, input, onInput, onSubmit, onQuestion, faqs,
  sending, waitingForFirstToken, blocked, portalLoading, portalError, chatError, onHandoff, onDeclineHandoff, onFeedback, onPlaces }: {
  messages: ChatMessage[];
  scrollRef: RefObject<HTMLDivElement | null>;
  input: string;
  onInput: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onQuestion: (question: string) => void;
  faqs: PublicFaq[];
  sending: boolean;
  waitingForFirstToken: boolean;
  blocked: boolean;
  portalLoading: boolean;
  portalError: string;
  chatError: string;
  onHandoff: (messageId: number) => void;
  onDeclineHandoff: (messageId: number) => void;
  onFeedback?: (messageId: number, helpful: boolean) => void;
  onPlaces?: () => void;
}) {
  const welcome = messages.length === 0;
  return (
    <section className={styles.chat} aria-label="Chat com o assistente acadêmico">
      {welcome && <PublicChatWelcome faqs={faqs} disabled={blocked} onQuestion={onQuestion} />}

      <div ref={scrollRef} role="log" aria-label="Conversa com o assistente" aria-live="polite" aria-relevant="additions text" aria-atomic="false"
        tabIndex={0} hidden={welcome} className={styles.history}>
        {messages.map((message) => (
          <ChatMessageRow role={message.role} key={message.id}>
            <p className="sr-only">{message.role === "assistant" ? "EchoMind" : "Você"}</p>
            {message.role === "assistant" ? (
              <div className="space-y-3 text-base leading-6 [&_p]:whitespace-pre-wrap [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 [&_li+li]:mt-1 [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4 [&_a]:outline-none [&_a:focus-visible]:ring-2 [&_a:focus-visible]:ring-ring [&_a:focus-visible]:ring-offset-2 [&_a:focus-visible]:ring-offset-card [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_pre]:rounded-sm [&_pre]:bg-muted [&_pre]:p-3 [&_pre]:text-sm [&_code]:font-mono [&_code]:text-sm [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground">
                <Markdown components={markdownComponents} remarkPlugins={remarkPlugins} skipHtml allowedElements={["p", "strong", "em", "a", "br", "ul", "ol", "li", "code", "pre", "blockquote"]} unwrapDisallowed>{message.content}</Markdown>
              </div>
            ) : <p className="whitespace-pre-wrap text-base leading-6">{message.content}</p>}
            {message.places && onPlaces ? (
              <div className={styles.replyActions}>
                <button type="button" className={styles.pill} onClick={onPlaces}><MapPin aria-hidden="true" />Abrir Locais</button>
              </div>
            ) : null}
            {message.handoff && message.handoff.status !== "declined" ? (
              <div className={styles.replyActions}>
                {message.handoff.status === "sent" ? <p role="status">Pergunta encaminhada para análise da equipe.</p> : <div className={styles.handoff}>
                  <p className="text-foreground">Não encontrei essa informação. Quer encaminhar sua pergunta para análise da equipe?</p>
                  <p>O envio é opcional e não garante uma resposta posterior. A conversa continua no histórico pelo prazo informado no aviso de privacidade.</p>
                  {message.handoff.error ? <p role="alert">{message.handoff.error}</p> : null}
                  <div role="group" aria-label="Encaminhamento da pergunta" className="flex flex-wrap gap-2">
                    <button type="button" className={styles.pill} data-variant="primary" disabled={message.handoff.status === "sending"} onClick={() => onHandoff(message.id)}>{message.handoff.status === "sending" ? "Enviando pergunta…" : "Enviar pergunta"}</button>
                    <button type="button" className={styles.pill} disabled={message.handoff.status === "sending"} onClick={() => onDeclineHandoff(message.id)}>Agora não</button>
                  </div>
                </div>}
              </div>
            ) : null}
            {message.feedback && onFeedback ? (
              <div className={styles.replyActions}>
                {message.feedback.status === "sent" ? <p role="status">Obrigado pela avaliação.</p> : <>
                  <p>Esta resposta ajudou?</p>
                  <div role="group" aria-label="Avaliação da resposta" className="flex gap-1">
                    <button type="button" className={styles.rate} aria-label="Sim, a resposta ajudou" disabled={message.feedback.status === "sending"} onClick={() => onFeedback(message.id, true)}><ThumbsUp aria-hidden="true" /></button>
                    <button type="button" className={styles.rate} aria-label="Não, a resposta não ajudou" disabled={message.feedback.status === "sending"} onClick={() => onFeedback(message.id, false)}><ThumbsDown aria-hidden="true" /></button>
                  </div>
                  {message.feedback.error ? <p role="alert">{message.feedback.error}</p> : null}
                </>}
              </div>
            ) : null}
          </ChatMessageRow>
        ))}
        {sending && waitingForFirstToken ? <p role="status" className="flex items-center gap-2 text-sm leading-5 text-muted-foreground"><span className="animate-spin motion-reduce:animate-none"><Loader2 aria-hidden="true" className="size-4" /></span>Buscando a melhor resposta...</p> : null}
      </div>

      {portalLoading && <p className={styles.notice} role="status">Carregando portal da instituição...</p>}
      {(portalError || chatError) && <p className={styles.notice} role="alert">{portalError || chatError}</p>}
      <ChatComposer input={input} onInput={onInput} onSubmit={onSubmit} sending={sending} blocked={blocked} />
    </section>
  );
}
