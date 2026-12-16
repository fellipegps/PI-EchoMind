"use client";

import { useState, useRef, useEffect, type ComponentProps } from "react";
import Markdown from "react-markdown";
import { Button } from "@/components/ui/button";
import { useTheme } from "next-themes";
import { Card } from "@/components/ui/card";
import { Loader2, Eraser } from "lucide-react";
import { toast } from "sonner";
import { PageContainer } from "@/components/page-container";
import { configApi, streamChat } from "@/lib/api";
import { remarkLinkifyUrls } from "@/lib/chat-links";
import { supabase } from "@/lib/supabase";
import { ChatComposer, ChatMessageRow } from "../../(public)/components/public-chat";
import { PortalShell, type PortalTabId } from "../../(public)/components/public-portal-shell";
import kiosk from "../../(public)/components/public-chat.module.css";
import knowledge from "../base-de-conhecimento/knowledge-base.module.css";
import { AgentWelcome } from "./agent-welcome";
import styles from "./agent.module.css";

interface Message {
  role: "user" | "assistant";
  content: string;
}

const userFriendlyError = (err: Error) => {
  if (err.message.toLowerCase().includes("docker")) {
    return "A IA não retornou resposta. Verifique a conexão com o servidor.";
  }
  return err.message;
};

const remarkPlugins = [remarkLinkifyUrls];
const allowedElements = ["p", "strong", "em", "a", "br", "ul", "ol", "li", "code", "pre", "blockquote"];
const markdownComponents = {
  a: ({ children, href }: ComponentProps<"a">) => (
    <a href={href} target="_blank" rel="noopener noreferrer"
      className="text-primary underline underline-offset-4">
      {children}
    </a>
  ),
};

// Mesma renderização do chat público: Markdown seguro (sem HTML bruto), para que
// **negrito**, listas e links apareçam formatados também no chat de teste.
function AssistantMarkdown({ text }: { text: string }) {
  return (
    <div className="space-y-2 whitespace-normal text-base leading-6 [&_p]:whitespace-pre-wrap [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li+li]:mt-1 [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_pre]:rounded-sm [&_pre]:bg-muted [&_pre]:p-3 [&_code]:font-mono [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground">
      <Markdown components={markdownComponents} remarkPlugins={remarkPlugins} skipHtml
        allowedElements={allowedElements} unwrapDisallowed>{text}</Markdown>
    </div>
  );
}

export default function ChatbotTest() {
  const { resolvedTheme } = useTheme();
  const [activeTab, setActiveTab] = useState<PortalTabId>("chat");
  const [portal, setPortal] = useState<{ slug: string; name: string }>();
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [tenantId, setTenantId] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Controla se o primeiro token já foi inserido como nova mensagem
  const firstTokenRef = useRef(true);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, loading, activeTab]);

  // A conversa de teste usa o tenant autenticado. Só as demais abas precisam do endereço público.
  const needsPortal = activeTab !== "chat" && !portal && Boolean(tenantId);
  useEffect(() => {
    if (!needsPortal) return;
    let cancelled = false;
    configApi.get()
      .then(({ public_slug, company_name }) => {
        if (!cancelled) setPortal({ slug: public_slug.trim(), name: company_name });
      })
      .catch(() => {
        if (!cancelled) setPortal({ slug: "", name: "" });
      });
    return () => { cancelled = true; };
  }, [needsPortal]);

  useEffect(() => {
    supabase.auth.getUser()
      .then(({ data }) => {
        if (data.user) setTenantId(data.user.id);
        else setPortal({ slug: "", name: "" });
      })
      .catch(() => setPortal({ slug: "", name: "" }));
  }, []);

  const sendMessage = async () => {
    const text = input.trim();
    if (!text || loading || !tenantId) return;

    // O teste do agente envia as últimas trocas, como o portal público.
    const history = messages.map(({ role, content }) => ({ role, content }));

    setInput("");
    firstTokenRef.current = true;

    // Adiciona apenas a mensagem do usuário — sem mensagem vazia do assistente
    setMessages((prev) => [...prev, { role: "user", content: text }]);
    setLoading(true);

    await streamChat(
      text,
      tenantId,
      // onToken: ignora tokens vazios; no primeiro token real, cria a mensagem
      // do assistente; nos seguintes, acumula no último item
      (token) => {
        if (!token) return;
        if (firstTokenRef.current) {
          firstTokenRef.current = false;
          setMessages((prev) => [...prev, { role: "assistant", content: token }]);
        } else {
          setMessages((prev) => {
            const updated = [...prev];
            updated[updated.length - 1] = {
              role: "assistant",
              content: updated[updated.length - 1].content + token,
            };
            return updated;
          });
        }
      },
      // onDone: stream chegou com conteúdo — apenas encerra o loading
      () => {
        setLoading(false);
      },
      // onError: stream vazio, erro HTTP, rede offline, etc.
      // Mostra no toast (não polui o chat com mensagem de erro)
      (err) => {
        toast.error(userFriendlyError(err) ?? "Erro ao conectar com a IA.", {
          duration: 6000,
        });
        setLoading(false);
      },
      history,
    );
  };

  const changeTab = (tab: PortalTabId) => {
    if (tenantId && portal?.slug === "" && tab !== "chat") setPortal(undefined);
    setActiveTab(tab);
  };

  const clearChat = () => {
    setMessages([]);
    toast.success("Conversa reiniciada");
  };

  // A última mensagem é do assistente E ainda está chegando tokens
  const isStreaming =
    loading &&
    messages.length > 0 &&
    messages[messages.length - 1].role === "assistant";

  // Ainda não chegou nenhum token (loading mas sem mensagem do assistente ainda)
  const isWaiting =
    loading &&
    (messages.length === 0 || messages[messages.length - 1].role === "user");
  const showWelcome = !messages.length && !loading;

  return (
    <PageContainer variant="wide" className={`${knowledge.page} ${styles.page} space-y-0 bg-transparent`}>
      <header className={`${knowledge.heading} ${styles.heading}`}>
        <h1>Testar Agente</h1>
        <p>Valide as respostas da sua IA em tempo real.</p>
      </header>

      <Card className={styles.chat}>
        <header className={styles.chatHeader}>
          <h2>Ambiente de teste</h2>
          <Button type="button" variant="ghost" onClick={clearChat} disabled={loading || activeTab !== "chat"}>
            <Eraser className="size-4" aria-hidden="true" />
            Limpar
          </Button>
        </header>

        <PortalShell activeTab={activeTab} onTabChange={changeTab}
          companyName={portal?.name || "Portal Acadêmico"} publicSlug={portal?.slug}
          previewTheme={resolvedTheme === "dark" ? "dark" : "light"}>
          <section className={kiosk.chat} aria-label="Chat de teste">
            {showWelcome && (
              <AgentWelcome
                key={tenantId}
                tenantId={tenantId}
                onSelect={(question) => {
                  setInput(question);
                  inputRef.current?.focus();
                }}
              />
            )}
            <div
              ref={scrollRef}
              role="log"
              aria-label="Conversa de teste"
              aria-live="polite"
              aria-relevant="additions text"
              tabIndex={showWelcome ? -1 : 0}
              className={showWelcome ? "sr-only" : kiosk.history}
            >
              {showWelcome && "Nenhuma mensagem enviada ainda."}
              {messages.map((msg, i) => (
                <ChatMessageRow role={msg.role} key={i}>
                  <div className="whitespace-pre-wrap text-base leading-6">
                    <span className="sr-only">{msg.role === "user" ? "Você: " : "Agente: "}</span>
                    {msg.role === "assistant" ? <AssistantMarkdown text={msg.content} /> : msg.content}
                    {isStreaming && i === messages.length - 1 && (
                      <span aria-hidden="true" className="ml-0.5 inline-block h-3.5 w-0.5 animate-pulse bg-current align-middle motion-reduce:animate-none" />
                    )}
                  </div>
                </ChatMessageRow>
              ))}
              {isWaiting && (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 aria-hidden="true" className="size-4 animate-spin motion-reduce:animate-none" />
                  Buscando a melhor resposta...
                </p>
              )}
            </div>
            <ChatComposer agentInput={inputRef} input={input} onInput={setInput}
              onSubmit={(event) => { event.preventDefault(); void sendMessage(); }}
              sending={loading} blocked={loading || !tenantId} />
            <p id="agent-status" role="status" className="sr-only">
              {isWaiting ? "Aguardando a primeira resposta do agente." : isStreaming ? "Recebendo resposta…" : "Pressione Enter para enviar."}
            </p>
          </section>
        </PortalShell>
      </Card>
    </PageContainer>
  );
}
