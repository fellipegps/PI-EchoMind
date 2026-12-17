import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPortal } from "react-dom";

const apiMocks = vi.hoisted(() => ({
  streamPublicChat: vi.fn(),
  submitPublicUnanswered: vi.fn(),
  submitPublicFeedback: vi.fn(),
  listFaqs: vi.fn(),
  listEvents: vi.fn(),
  getInstitution: vi.fn(),
  publicMap: vi.fn(),
}));

vi.mock("@/lib/geocampus-api", () => ({ geoCampusApi: { publicMap: apiMocks.publicMap } }));

vi.mock("@/lib/api", () => ({
  streamPublicChat: apiMocks.streamPublicChat,
  submitPublicUnanswered: apiMocks.submitPublicUnanswered,
  submitPublicFeedback: apiMocks.submitPublicFeedback,
  publicPortalApi: {
    listFaqs: apiMocks.listFaqs,
    listEvents: apiMocks.listEvents,
    getInstitution: apiMocks.getInstitution,
  },
}));

vi.mock("./public-campus-navigator", () => ({
  PublicCampusNavigator: ({ publicSlug, directoryTarget }: { publicSlug: string; directoryTarget: HTMLElement | null }) => <>
    <div role="region" aria-label="Navegação geográfica do campus">{publicSlug}</div>
    {directoryTarget && createPortal(<input type="search" aria-label="Buscar no campus" />, directoryTarget)}
  </>,
}));

import { PublicPortal } from "./public-portal";

const faq = {
  id: "faq-1",
  question: "Como faço minha rematrícula?",
  answer: "Pelo portal do aluno.",
  show_in_chatbot: true,
  created_at: "2026-09-14T10:00:00Z",
};

const publicEvent = {
  id: "event-1",
  title: "Mostra de projetos reais",
  event_date: "2099-08-15",
  event_end_date: "2099-08-17",
  event_type: "evento_social",
  course: "Engenharia Civil",
  description: "Projetos desenvolvidos pelos estudantes.",
  location: "Auditório Central",
  image_url: "https://cdn.example.com/mostra.webp",
  link_url: "https://example.com/mostra",
};

describe("PublicPortal", () => {
  it("retorna diretamente à lista de locais depois de consultar uma ficha", async () => {
    render(<PublicPortal publicSlug="universidade" initialTab="locais" />);
    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    expect(screen.getByRole("button", { name: "Locais" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("region", { name: "Navegação geográfica do campus" })).toHaveTextContent("universidade");
    expect(screen.queryByRole("textbox", { name: "Digite sua pergunta" })).not.toBeInTheDocument();
  });
  it("mantém ?tab= na URL igual à aba aberta, para o reload voltar à mesma aba", async () => {
    window.history.replaceState(null, "", "/p/universidade?tab=eventos");
    render(<PublicPortal publicSlug="universidade" initialTab="eventos" />);
    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    expect(window.location.search).toBe("?tab=eventos");
    await userEvent.click(screen.getByRole("button", { name: "Chat" }));
    expect(window.location.search).toBe("");
    await userEvent.click(screen.getByRole("button", { name: "Locais" }));
    expect(window.location.search).toBe("?tab=locais");
    window.history.replaceState(null, "", "/");
  });
  it("permite conversar sem aviso completo, mantendo as abas de eventos e locais", async () => {
    apiMocks.getInstitution.mockResolvedValue({ company_name: "Instituição", privacy_ready: false });
    render(<PublicPortal publicSlug="instituicao" />);
    await screen.findByRole("heading", { name: "Instituição" });
    const input = screen.getByRole("textbox", { name: "Digite sua pergunta" });
    expect(input).toBeEnabled();
    await userEvent.type(input, "Onde fica a secretaria?");
    expect(screen.getByRole("button", { name: "Enviar pergunta" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "Enviar pergunta" }));
    expect(apiMocks.streamPublicChat).toHaveBeenCalledWith("Onde fica a secretaria?", "instituicao", expect.any(Function), expect.any(Function), expect.any(Function), []);
    expect(screen.getByRole("button", { name: "Eventos" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Locais" })).toBeEnabled();
  });
  it("envia a conversa anterior junto com a pergunta de seguimento", async () => {
    apiMocks.getInstitution.mockResolvedValue({ company_name: "Instituição", privacy_ready: true });
    apiMocks.streamPublicChat.mockImplementationOnce(async (_q: string, _s: string, onToken: (t: string) => void, onDone: () => void) => {
      onToken("No bloco B.");
      onDone();
    });
    render(<PublicPortal publicSlug="instituicao" />);
    await screen.findByRole("heading", { name: "Instituição" });
    const input = screen.getByRole("textbox", { name: "Digite sua pergunta" });
    await userEvent.type(input, "Onde fica a biblioteca?");
    await userEvent.click(screen.getByRole("button", { name: "Enviar pergunta" }));
    await screen.findByText("No bloco B.");
    await userEvent.type(input, "E o horário dela?");
    await userEvent.click(screen.getByRole("button", { name: "Enviar pergunta" }));
    expect(apiMocks.streamPublicChat).toHaveBeenLastCalledWith(
      "E o horário dela?", "instituicao", expect.any(Function), expect.any(Function), expect.any(Function),
      [{ role: "user", content: "Onde fica a biblioteca?" }, { role: "assistant", content: "No bloco B." }],
    );
  });
  it("compartilha os atalhos recolhidos no chat, em Eventos e em Locais, preservando o rascunho", async () => {
    const user = userEvent.setup();
    render(<PublicPortal publicSlug="universidade" />);
    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    const input = screen.getByRole("textbox", { name: "Digite sua pergunta" });
    await user.type(input, "Meu rascunho");
    const nav = within(screen.getByRole("navigation", { name: "Navegação principal" }));
    for (const [name, description] of [
      ["Chat", "Nova conversa? O que vamos descobrir hoje?"],
      ["Eventos", "Próximos eventos Confira a agenda do campus."],
      ["Locais", "Mapa do campus Encontre blocos e salas."],
    ]) {
      const button = nav.getByRole("button", { name });
      await user.hover(button);
      expect(button).not.toHaveAttribute("title");
      expect(button).toHaveAccessibleDescription(description);
      expect(button).toHaveAttribute("aria-describedby", within(button).getByRole("tooltip", { hidden: true }).id);
    }
    expect(input).toHaveValue("Meu rascunho");
    expect(nav.getByRole("button", { name: "Chat" })).toHaveAttribute("aria-current", "page");
    await user.click(screen.getByRole("button", { name: "Abrir menu" }));
    expect(nav.queryByRole("tooltip", { hidden: true })).toBeNull();
    await user.click(nav.getByRole("button", { name: "Eventos" }));
    expect(nav.getAllByRole("tooltip", { hidden: true })).toHaveLength(3);
    expect(nav.getByRole("button", { name: "Eventos" })).toHaveAttribute("aria-current", "page");
    const chat = nav.getByRole("button", { name: "Chat" });
    await user.hover(chat);
    expect(chat).toHaveAccessibleDescription("Nova conversa? O que vamos descobrir hoje?");
    expect(screen.getByRole("region", { name: "Próximos eventos" })).toBeInTheDocument();
    await user.click(nav.getByRole("button", { name: "Locais" }));
    expect(nav.getAllByRole("tooltip", { hidden: true })).toHaveLength(3);
    expect(nav.getByRole("button", { name: "Locais" })).toHaveAccessibleDescription("Mapa do campus Encontre blocos e salas.");
    await user.click(nav.getByRole("button", { name: "Chat" }));
    expect(nav.getAllByRole("tooltip", { hidden: true })).toHaveLength(3);
    expect(screen.getByRole("textbox", { name: "Digite sua pergunta" })).toHaveValue("Meu rascunho");
  });

  it("expande a própria navegação, mantém a privacidade e devolve o foco com Escape", async () => {
    const user = userEvent.setup();
    render(<PublicPortal publicSlug="universidade" />);
    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    const input = screen.getByRole("textbox", { name: "Digite sua pergunta" });
    expect(input).toHaveAttribute("maxLength", "2000");
    expect(screen.queryByText(/Você conversa com uma IA/)).not.toBeInTheDocument();
    const toggle = screen.getByRole("button", { name: "Abrir menu" });
    const navigation = screen.getByRole("navigation", { name: "Navegação principal" });
    expect(toggle).toHaveAttribute("aria-controls", navigation.id);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("EchoMind")).not.toBeInTheDocument();
    expect(within(navigation).getByText("Chat")).toHaveClass("sr-only");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("navigation")).toBe(navigation);
    expect(screen.getByText("EchoMind")).toBeInTheDocument();
    for (const label of ["Chat", "Eventos", "Locais"]) {
      expect(within(navigation).getByText(label)).not.toHaveClass("sr-only");
    }
    expect(screen.queryByRole("complementary")).not.toBeInTheDocument();
    expect(screen.queryByText(publicEvent.title)).not.toBeInTheDocument();
    const footer = screen.getByRole("contentinfo");
    expect(within(footer).getByRole("link", { name: "Privacidade e contato sobre dados pessoais" })).toHaveAttribute("href", "/p/universidade/privacidade");
    await user.tab();
    await user.keyboard("{Escape}");
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(footer).not.toBeInTheDocument();
    expect(screen.queryByText("EchoMind")).not.toBeInTheDocument();
  });
  it("esconde a aba Locais quando a instituição não publicou campus", async () => {
    apiMocks.publicMap.mockResolvedValue({ campuses: [], buildings: [], spaces: [], landmarks: [] });
    render(<PublicPortal publicSlug="nova-instituicao" initialTab="locais" />);
    await waitFor(() => expect(screen.queryByRole("button", { name: "Locais" })).not.toBeInTheDocument());
    expect(screen.getByRole("button", { name: "Chat" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("region", { name: "Navegação geográfica do campus" })).not.toBeInTheDocument();
    expect(apiMocks.publicMap).toHaveBeenCalledWith("nova-instituicao");
  });
  it("mantém a aba Locais quando o mapa não carrega, para mostrar o aviso", async () => {
    apiMocks.publicMap.mockRejectedValue(new Error("falha"));
    render(<PublicPortal publicSlug="universidade" initialTab="locais" />);
    await waitFor(() => expect(apiMocks.publicMap).toHaveBeenCalled());
    expect(screen.getByRole("button", { name: "Locais" })).toHaveAttribute("aria-current", "page");
  });

  it("alterna o tema só no totem e preserva o rascunho e a dica do campo vazio", async () => {
    const user = userEvent.setup();
    render(<PublicPortal publicSlug="universidade" />);
    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    const shell = screen.getByRole("main").parentElement;
    const rootClass = document.documentElement.className;
    const input = screen.getByRole("textbox", { name: "Digite sua pergunta" });
    expect(shell).toHaveAttribute("data-theme", "dark");
    expect(screen.getByText("Faça uma pergunta")).toHaveAttribute("aria-hidden", "true");
    await user.type(input, "Matrícula");
    expect(screen.queryByText("Faça uma pergunta")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Ativar tema claro" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Abrir menu" }));
    await user.click(screen.getByRole("button", { name: "Ativar tema claro" }));
    expect(shell).toHaveAttribute("data-theme", "light");
    expect(document.documentElement.className).toBe(rootClass);
    expect(input).toHaveValue("Matrícula");
    await user.click(screen.getByRole("button", { name: "Ativar tema escuro" }));
    expect(shell).toHaveAttribute("data-theme", "dark");
    await user.clear(input);
    await user.tab();
    expect(screen.getByText("Faça uma pergunta")).toBeInTheDocument();
    expect(apiMocks.streamPublicChat).not.toHaveBeenCalled();
  });
  it("mantém o tema nos eventos e não exibe o link de privacidade nessa aba", async () => {
    const user = userEvent.setup();
    render(<PublicPortal publicSlug="universidade" />);
    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    await user.click(screen.getByRole("button", { name: "Abrir menu" }));
    await user.click(screen.getByRole("button", { name: "Ativar tema claro" }));
    await user.click(screen.getByRole("button", { name: "Eventos" }));
    const shell = screen.getByRole("main").parentElement;
    expect(shell).toHaveAttribute("data-theme", "light");
    expect(screen.queryByText(/Privacidade e contato/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Abrir menu" }));
    expect(screen.queryByText(/Privacidade e contato/)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Ativar tema escuro" }));
    expect(shell).toHaveAttribute("data-theme", "dark");
    await user.click(screen.getByRole("button", { name: "Chat" }));
    expect(screen.getByRole("main").parentElement).toHaveAttribute("data-theme", "dark");
  });

  it("oferece somente o navegador geográfico na aba Locais", async () => {
    render(<PublicPortal publicSlug="universidade" />);
    await userEvent.click(screen.getByRole("button", { name: "Locais" }));
    expect(screen.getByRole("region", { name: "Navegação geográfica do campus" })).toHaveTextContent("universidade");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    const navigation = screen.getByRole("navigation", { name: "Navegação principal" });
    expect(within(navigation).getAllByRole("button").map(button => button.getAttribute("aria-label"))).toEqual(["Chat", "Eventos", "Locais"]);
    expect(screen.getByRole("button", { name: "Abrir menu" })).toHaveAttribute("aria-expanded", "false");
    expect(within(navigation).getByText("Locais")).toHaveClass("sr-only");
    // A aba Locais segue o tema escuro padrão das demais páginas do portal.
    expect(navigation.parentElement).toHaveAttribute("data-theme", "dark");
  });
  beforeEach(() => {
    apiMocks.streamPublicChat.mockReset();
    apiMocks.submitPublicUnanswered.mockReset();
    apiMocks.submitPublicUnanswered.mockResolvedValue(undefined);
    apiMocks.submitPublicFeedback.mockReset();
    apiMocks.submitPublicFeedback.mockResolvedValue(undefined);
    apiMocks.listFaqs.mockReset();
    apiMocks.listEvents.mockReset();
    apiMocks.getInstitution.mockReset();
    apiMocks.publicMap.mockReset();
    apiMocks.publicMap.mockResolvedValue({
      campuses: [{ id: "c1", name: "Campus Centro", description: null, center_lat: 0, center_lng: 0, zoom: 17, active: true }],
      buildings: [], spaces: [], landmarks: [],
    });
    apiMocks.listFaqs.mockResolvedValue([faq]);
    apiMocks.listEvents.mockResolvedValue([publicEvent]);
    apiMocks.getInstitution.mockResolvedValue({ company_name: "UniEVANGÉLICA", privacy_ready: true });
  });

  it("carrega instituição e FAQs somente pelo slug público do link", async () => {
    render(<PublicPortal publicSlug="unievangelica-anapolis" />);

    expect(await screen.findByRole("heading", { name: "UniEVANGÉLICA" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: faq.question })).toBeInTheDocument();
    expect(apiMocks.listFaqs).toHaveBeenCalledWith("unievangelica-anapolis");
    expect(apiMocks.listEvents).toHaveBeenCalledWith("unievangelica-anapolis");
    expect(apiMocks.getInstitution).toHaveBeenCalledWith("unievangelica-anapolis");
    expect(screen.getByRole("button", { name: "Chat" })).toHaveAttribute("aria-current", "page");
  });

  it("alterna três das quatro FAQs a cada dez segundos e pausa com foco ou ponteiro", async () => {
    vi.useFakeTimers();
    try {
      const questions = ["Portal", "Calendário", "Documentos", "Matrícula"];
      apiMocks.listFaqs.mockResolvedValue(questions.map(question => ({ ...faq, id: question, question })));
      await act(async () => { render(<PublicPortal publicSlug="universidade" />); });
      const visible = () => within(screen.getByRole("group", { name: "Perguntas frequentes" }))
        .getAllByRole("button").map((button) => button.textContent);
      expect(screen.queryByText("O que temos para hoje?")).not.toBeInTheDocument();
      const mark = screen.getByRole("img", { name: "EchoMind" });
      expect(screen.queryByRole("article")).not.toBeInTheDocument();
      expect(visible()).toEqual(["Calendário", "Portal", "Matrícula"]);
      act(() => vi.advanceTimersByTime(9999));
      expect(visible()[1]).toBe("Portal");
      act(() => vi.advanceTimersByTime(1));
      expect(visible()).toEqual(["Documentos", "Calendário", "Portal"]);
      expect(screen.getByRole("img", { name: "EchoMind" })).toBe(mark);
      const current = screen.getByRole("button", { name: "Calendário" });
      act(() => current.focus());
      act(() => vi.advanceTimersByTime(10_000));
      expect(current).toHaveFocus();
      expect(visible()[1]).toBe("Calendário");
      act(() => current.blur());
      fireEvent.pointerEnter(current);
      act(() => vi.advanceTimersByTime(10_000));
      expect(visible()[1]).toBe("Calendário");
      fireEvent.pointerLeave(current);
      for (const expected of ["Documentos", "Matrícula", "Portal"]) {
        act(() => vi.advanceTimersByTime(10_000));
        expect(visible()[1]).toBe(expected);
      }
      expect(apiMocks.streamPublicChat).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("substitui a marca e as sugestões pela conversa ao tocar em uma pergunta", async () => {
    apiMocks.streamPublicChat.mockImplementation(async (_question, _slug, token, done) => {
      token("Resposta do portal."); done();
    });
    render(<PublicPortal publicSlug="universidade" />);
    await userEvent.click(await screen.findByRole("button", { name: faq.question }));
    expect(screen.queryByRole("img", { name: "EchoMind" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Perguntas frequentes" })).not.toBeInTheDocument();
    const log = screen.getByRole("log");
    expect(within(log).getByRole("article", { name: "Sua pergunta" })).toHaveTextContent(faq.question);
    expect(within(log).getByRole("article", { name: "Resposta do assistente" })).toHaveTextContent("Resposta do portal.");
    expect(apiMocks.streamPublicChat).toHaveBeenCalledOnce();
  });

  it("permite enviar com Enter mesmo sem perguntas frequentes", async () => {
    apiMocks.listFaqs.mockResolvedValue([]);
    render(<PublicPortal publicSlug="universidade" />);
    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    expect(screen.getByRole("img", { name: "EchoMind" })).toBeInTheDocument();
    expect(screen.queryByText("O que temos para hoje?")).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Perguntas frequentes" })).not.toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: "Digite sua pergunta" }), "Secretaria?{Enter}");
    expect(apiMocks.streamPublicChat.mock.calls[0].slice(0, 2)).toEqual(["Secretaria?", "universidade"]);
  });

  it("envia a pergunta ao chat real e acumula os tokens da resposta", async () => {
    const user = userEvent.setup();
    apiMocks.streamPublicChat.mockImplementation(
      async (_question, publicSlug, onToken, onDone) => {
        expect(publicSlug).toBe("unievangelica-anapolis");
        onToken("A rematrícula ");
        onToken("está disponível.");
        onDone();
      }
    );
    render(<PublicPortal publicSlug="unievangelica-anapolis" />);

    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    await user.type(screen.getByLabelText("Digite sua pergunta"), "Qual é o prazo?");
    await user.click(screen.getByRole("button", { name: "Enviar pergunta" }));

    expect(screen.getByText("Qual é o prazo?")).toBeInTheDocument();
    expect(await screen.findByText("A rematrícula está disponível.")).toBeInTheDocument();
    expect(apiMocks.streamPublicChat).toHaveBeenCalledOnce();
  });

  it("somente encaminha após confirmar, desabilita duplo clique e mostra sucesso", async () => {
    let finish!: () => void;
    apiMocks.submitPublicUnanswered.mockReturnValue(new Promise<void>(resolve => { finish = resolve; }));
    apiMocks.streamPublicChat.mockImplementation(async (_question, _slug, token, done) => {
      token("Não tenho essa informação."); done({ unanswered_token: "a".repeat(43) });
    });
    const user = userEvent.setup();
    render(<PublicPortal publicSlug="unievangelica-anapolis" />);
    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    await user.type(screen.getByLabelText("Digite sua pergunta"), "Qual é o prazo?");
    await user.click(screen.getByRole("button", { name: "Enviar pergunta" }));
    const group = await screen.findByRole("group", { name: "Encaminhamento da pergunta" });
    expect(apiMocks.submitPublicUnanswered).not.toHaveBeenCalled();
    expect(screen.getByText(/A conversa continua no histórico/)).toBeInTheDocument();
    const send = within(group).getByRole("button", { name: "Enviar pergunta" });
    fireEvent.click(send); fireEvent.click(send);
    expect(send).toBeDisabled();
    expect(within(group).getByRole("button", { name: "Agora não" })).toBeDisabled();
    expect(apiMocks.submitPublicUnanswered).toHaveBeenCalledExactlyOnceWith("unievangelica-anapolis", "a".repeat(43));
    await act(async () => finish());
    expect(await screen.findByText("Pergunta encaminhada para análise da equipe.")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Encaminhamento da pergunta" })).not.toBeInTheDocument();
  });

  it("permite avaliar uma resposta uma única vez e tentar de novo após falha", async () => {
    apiMocks.submitPublicFeedback.mockRejectedValueOnce(new Error("Falha sintética"));
    apiMocks.streamPublicChat.mockImplementation(async (_question, _slug, token, done) => {
      token("A matrícula vai até 10 de fevereiro."); done({ unanswered_token: null, feedback_token: "b".repeat(43) });
    });
    const user = userEvent.setup();
    render(<PublicPortal publicSlug="unievangelica-anapolis" />);
    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    await user.type(screen.getByLabelText("Digite sua pergunta"), "Qual é o prazo?");
    await user.click(screen.getByRole("button", { name: "Enviar pergunta" }));
    const group = await screen.findByRole("group", { name: "Avaliação da resposta" });
    expect(screen.queryByRole("group", { name: "Encaminhamento da pergunta" })).not.toBeInTheDocument();
    await user.click(within(group).getByRole("button", { name: "Sim, a resposta ajudou" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível registrar a avaliação.");
    await user.click(screen.getByRole("button", { name: "Sim, a resposta ajudou" }));
    expect(await screen.findByText("Obrigado pela avaliação.")).toBeInTheDocument();
    expect(apiMocks.submitPublicFeedback).toHaveBeenCalledTimes(2);
    expect(apiMocks.submitPublicFeedback).toHaveBeenLastCalledWith("unievangelica-anapolis", "b".repeat(43), true);
    expect(screen.queryByRole("group", { name: "Avaliação da resposta" })).not.toBeInTheDocument();
  });

  it("leva à aba Locais quando a resposta indica a maquete do campus", async () => {
    apiMocks.streamPublicChat.mockImplementation(async (_question, _slug, token, done) => {
      token("Acesse a página **Locais** para ver a maquete 3D."); done({ unanswered_token: null, places: true });
    });
    const user = userEvent.setup();
    render(<PublicPortal publicSlug="universidade" />);
    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    await user.type(screen.getByLabelText("Digite sua pergunta"), "Onde fica o bloco B?");
    await user.click(screen.getByRole("button", { name: "Enviar pergunta" }));
    await user.click(await screen.findByRole("button", { name: "Abrir Locais" }));
    expect(screen.getByRole("button", { name: "Locais" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("region", { name: "Navegação geográfica do campus" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Chat" }));
    expect(screen.getByText("Onde fica o bloco B?")).toBeInTheDocument();
  });

  it("Agora não fecha a opção sem encaminhar a pergunta", async () => {
    apiMocks.streamPublicChat.mockImplementation(async (_question, _slug, token, done) => {
      token("Não tenho essa informação."); done({ unanswered_token: "a".repeat(43) });
    });
    const user = userEvent.setup();
    render(<PublicPortal publicSlug="unievangelica-anapolis" />);
    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    await user.type(screen.getByLabelText("Digite sua pergunta"), "Qual o prazo?");
    await user.click(screen.getByRole("button", { name: "Enviar pergunta" }));
    await user.click(await screen.findByRole("button", { name: "Agora não" }));
    expect(screen.queryByRole("group", { name: "Encaminhamento da pergunta" })).not.toBeInTheDocument();
    expect(apiMocks.submitPublicUnanswered).not.toHaveBeenCalled();
    expect(screen.getByText("Não tenho essa informação.")).toBeInTheDocument();
  });

  it("mantém a confirmação na resposta correta e permite tentar novamente após falha", async () => {
    apiMocks.submitPublicUnanswered.mockRejectedValueOnce(new Error("Falha sintética"));
    apiMocks.streamPublicChat.mockImplementation(async (_question, _slug, token, done) => {
      token("Resposta sem informação."); done({ unanswered_token: "a".repeat(43) });
    });
    const user = userEvent.setup();
    render(<PublicPortal publicSlug="unievangelica-anapolis" />);
    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    await user.type(screen.getByLabelText("Digite sua pergunta"), "Qual o prazo?");
    await user.click(screen.getByRole("button", { name: "Enviar pergunta" }));
    apiMocks.streamPublicChat.mockImplementation(async (_question, _slug, token, done) => { token("Resposta conhecida."); done(); });
    await user.type(screen.getByLabelText("Digite sua pergunta"), "Onde fica o campus?");
    await user.click(screen.getByLabelText("Digite sua pergunta").closest("form")!.querySelector("button")!);
    const original = screen.getByText("Resposta sem informação.").closest("article")!;
    const latest = screen.getByText("Resposta conhecida.").closest("article")!;
    expect(within(latest).queryByRole("group")).not.toBeInTheDocument();
    await user.click(within(original).getByRole("button", { name: "Enviar pergunta" }));
    expect(await within(original).findByRole("alert")).toHaveTextContent("Não foi possível encaminhar");
    await user.click(within(original).getByRole("button", { name: "Enviar pergunta" }));
    expect(await within(original).findByText("Pergunta encaminhada para análise da equipe.")).toBeInTheDocument();
    expect(apiMocks.submitPublicUnanswered).toHaveBeenCalledTimes(2);
  });

  it("não oferece encaminhamento em resposta conhecida ou falha técnica", async () => {
    const user = userEvent.setup();
    apiMocks.streamPublicChat.mockImplementation(async (_question, _slug, token, done) => { token("Resposta conhecida."); done({ unanswered_token: null }); });
    render(<PublicPortal publicSlug="unievangelica-anapolis" />);
    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    await user.type(screen.getByLabelText("Digite sua pergunta"), "Qual o prazo?");
    await user.click(screen.getByRole("button", { name: "Enviar pergunta" }));
    expect(screen.queryByRole("button", { name: "Agora não" })).not.toBeInTheDocument();
    apiMocks.streamPublicChat.mockImplementation(async (_question, _slug, token, _done, error) => { token("Resposta parcial."); error(new Error("Interrupção")); });
    await user.type(screen.getByLabelText("Digite sua pergunta"), "Outra dúvida");
    await user.click(screen.getByRole("button", { name: "Enviar pergunta" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível obter uma resposta");
    expect(screen.queryByRole("button", { name: "Agora não" })).not.toBeInTheDocument();
    expect(apiMocks.submitPublicUnanswered).not.toHaveBeenCalled();
  });

  it("formata o negrito da resposta mesmo quando os marcadores chegam em partes", async () => {
    const user = userEvent.setup();
    apiMocks.streamPublicChat.mockImplementation(async (_question, _publicSlug, onToken, onDone) => {
      onToken("Acesse o **Portal do ");
      onToken("Aluno** e consulte **Disciplinas** (Fonte: FAQ).");
      onDone();
    });
    render(<PublicPortal publicSlug="unievangelica-anapolis" />);

    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    await user.type(screen.getByLabelText("Digite sua pergunta"), "Onde vejo minhas notas?");
    await user.click(screen.getByRole("button", { name: "Enviar pergunta" }));

    const portal = await screen.findByText("Portal do Aluno");
    expect(portal).toHaveProperty("tagName", "STRONG");
    expect(screen.getByText("Disciplinas")).toHaveProperty("tagName", "STRONG");
    expect(portal.closest("div")).toHaveTextContent("Acesse o Portal do Aluno e consulte Disciplinas (Fonte: FAQ).");
    expect(portal.closest("div")).not.toHaveTextContent("**");
  });

  it("transforma endereços da resposta em links que abrem em nova aba", async () => {
    const user = userEvent.setup();
    const edital = "https://www.ovg.org.br/site/wp-content/uploads/2026/06/PROBEM-Edital-01-2026-Processo-Seletivo-2026-2-retificado.pdf";
    apiMocks.streamPublicChat.mockImplementation(async (_question, _publicSlug, onToken, onDone) => {
      onToken(`Confira o edital: ${edital}. Ou veja o [site](https://teste.local) e \`https://codigo.local\`.`);
      onDone();
    });
    render(<PublicPortal publicSlug="unievangelica-anapolis" />);

    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    await user.type(screen.getByLabelText("Digite sua pergunta"), "Onde está o edital?");
    await user.click(screen.getByRole("button", { name: "Enviar pergunta" }));

    const link = await screen.findByRole("link", { name: edital });
    expect(link).toHaveAttribute("href", edital);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.getByRole("link", { name: "site" })).toHaveAttribute("href", "https://teste.local");
    expect(screen.queryByRole("link", { name: "https://codigo.local" })).toBeNull();
  });

  it("bloqueia o chat e não consulta APIs quando o link não possui slug", () => {
    render(<PublicPortal />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Link inválido. Solicite à instituição o endereço correto do portal."
    );
    expect(screen.getByLabelText("Digite sua pergunta")).toBeDisabled();
    expect(apiMocks.listFaqs).not.toHaveBeenCalled();
    expect(apiMocks.listEvents).not.toHaveBeenCalled();
    expect(apiMocks.getInstitution).not.toHaveBeenCalled();
    expect(apiMocks.streamPublicChat).not.toHaveBeenCalled();
  });

  it("mostra erro amigável quando o slug público não existe", async () => {
    apiMocks.getInstitution.mockRejectedValue(new Error("404 interno"));

    render(<PublicPortal publicSlug="instituicao-inexistente" />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Instituição não encontrada. Verifique o endereço e tente novamente."
    );
    expect(screen.getByLabelText("Digite sua pergunta")).toBeDisabled();
  });

  it("mantém somente chat, eventos e locais na navegação do MVP", async () => {
    const user = userEvent.setup();
    render(<PublicPortal publicSlug="unievangelica-anapolis" />);

    expect(screen.getByRole("button", { name: "Chat" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Eventos" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Locais" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Avisos" })).not.toBeInTheDocument();
    expect(screen.queryByText("Avisos gerais")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Eventos" }));
    expect(screen.getByRole("heading", { name: "Próximos eventos" })).toBeInTheDocument();
    expect(screen.getByText(publicEvent.title)).toBeInTheDocument();
    expect(screen.getByText(publicEvent.location)).toBeInTheDocument();
    expect(screen.getByText(/15 a 17 de Agosto de 2099/)).toBeInTheDocument();
    expect(screen.getByText(publicEvent.course)).toBeInTheDocument();
    expect(screen.getByRole("img", { name: publicEvent.title })).toHaveAttribute(
      "src",
      publicEvent.image_url
    );
    expect(screen.queryByText("Saiba mais")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: publicEvent.link_url })).toHaveAttribute("target", "_blank");
    expect(screen.getByRole("link", { name: publicEvent.link_url })).toHaveAttribute(
      "rel",
      "noopener noreferrer"
    );
    expect(screen.queryByText("Semana da Tecnologia")).not.toBeInTheDocument();
  });

  it("oferece uma única navegação com seleção e regiões operáveis por teclado", async () => {
    const user = userEvent.setup();
    render(<PublicPortal publicSlug="unievangelica-anapolis" />);
    await screen.findByRole("heading", { level: 1, name: "UniEVANGÉLICA" });
    const navigation = screen.getByRole("navigation", { name: "Navegação principal" });
    expect(within(navigation).getAllByRole("button")).toHaveLength(3);
    await user.tab();
    expect(screen.getByRole("button", { name: "Abrir menu" })).toHaveFocus();
    await user.tab();
    expect(within(navigation).getByRole("button", { name: "Chat" })).toHaveFocus();
    await user.tab();
    await user.keyboard("{Enter}");
    expect(screen.getByRole("region", { name: "Próximos eventos" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Abrir menu" })).toHaveAttribute("aria-expanded", "false");
    expect(within(navigation).getByText("Eventos")).toHaveClass("sr-only");
    expect(within(navigation).getByRole("button", { name: "Eventos" })).toHaveAttribute("aria-current", "page");
    await user.tab();
    await user.keyboard(" ");
    const mapSection = screen.getByRole("region", { name: "Locais do campus" });
    const places = within(navigation).getByRole("button", { name: "Locais" });
    expect(places).toHaveAttribute("aria-current", "page");
    expect(places).not.toHaveAttribute("aria-expanded");
    // Como no painel administrativo, a lista de blocos fica ao lado do mapa, fora da navegação.
    const search = await screen.findByRole("searchbox", { name: "Buscar no campus" });
    expect(navigation).not.toContainElement(search);
    expect(mapSection).not.toContainElement(search);
    await user.click(places);
    expect(search).toBeVisible();
    expect(mapSection).toBeVisible();
    expect(within(navigation).getAllByRole("button").filter((button) => button.getAttribute("aria-current") === "page")).toHaveLength(1);
  });

  it("preserva conversa pendente, tokens e rascunho ao navegar, sem repetir as consultas institucionais", async () => {
    const user = userEvent.setup();
    let onToken!: (token: string) => void;
    let onDone!: () => void;
    apiMocks.streamPublicChat.mockImplementation((_question, _slug, token, done) => {
      onToken = token;
      onDone = done;
      return Promise.resolve();
    });
    render(<PublicPortal publicSlug="unievangelica-anapolis" />);
    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    await user.type(screen.getByLabelText("Digite sua pergunta"), "Pergunta em andamento");
    await user.click(screen.getByRole("button", { name: "Enviar pergunta" }));
    await user.click(screen.getByRole("button", { name: "Eventos" }));
    await act(async () => onToken("Resposta parcial "));
    await user.click(screen.getByRole("button", { name: "Locais" }));
    await user.click(screen.getByRole("button", { name: "Chat" }));
    expect(screen.getByText("Pergunta em andamento")).toBeInTheDocument();
    expect(screen.getByText("Resposta parcial")).toBeInTheDocument();
    expect(screen.getByLabelText("Digite sua pergunta")).toBeDisabled();
    await act(async () => { onToken("preservada."); onDone(); });
    expect(screen.getByText("Resposta parcial preservada.")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Digite sua pergunta"), "Rascunho preservado");
    const input = screen.getByLabelText("Digite sua pergunta");
    fireEvent.resize(window);
    expect(screen.getByLabelText("Digite sua pergunta")).toBe(input);
    await user.click(screen.getByRole("button", { name: "Eventos" }));
    await user.click(screen.getByRole("button", { name: "Chat" }));
    expect(screen.getByLabelText("Digite sua pergunta")).toHaveValue("Rascunho preservado");
    expect(screen.getByText("Resposta parcial preservada.")).toBeInTheDocument();
    for (const query of [apiMocks.getInstitution, apiMocks.listFaqs, apiMocks.listEvents]) {
      expect(query).toHaveBeenCalledOnce();
      expect(query).toHaveBeenCalledWith("unievangelica-anapolis");
    }
    expect(apiMocks.streamPublicChat).toHaveBeenCalledOnce();
  });

  it("remove a capa quebrada e mantém o card do evento", async () => {
    const user = userEvent.setup();
    render(<PublicPortal publicSlug="unievangelica-anapolis" />);

    await user.click(screen.getByRole("button", { name: "Eventos" }));
    const cover = await screen.findByRole("img", { name: publicEvent.title });
    fireEvent.error(cover);

    expect(screen.queryByRole("img", { name: publicEvent.title })).not.toBeInTheDocument();
    expect(screen.getByText(publicEvent.title)).toBeInTheDocument();
  });

  it("trata lista vazia e falha de eventos sem expor detalhes internos", async () => {
    const user = userEvent.setup();
    apiMocks.listEvents.mockResolvedValueOnce([]);
    const { unmount } = render(<PublicPortal publicSlug="unievangelica-anapolis" />);

    await user.click(screen.getByRole("button", { name: "Eventos" }));
    expect(await screen.findByText("Nenhum evento programado no momento.")).toBeInTheDocument();
    unmount();

    apiMocks.listEvents.mockRejectedValueOnce(new Error("segredo interno"));
    render(<PublicPortal publicSlug="unievangelica-anapolis" />);
    await user.click(screen.getByRole("button", { name: "Eventos" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não foi possível carregar os eventos agora."
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent("segredo interno");
  });

  it("mostra erro seguro quando o streaming falha", async () => {
    const user = userEvent.setup();
    apiMocks.streamPublicChat.mockImplementation(
      async (_question, _publicSlug, _onToken, _onDone, onError) => {
        onError(new Error("segredo interno"));
      }
    );
    render(<PublicPortal publicSlug="unievangelica-anapolis" />);

    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    await user.type(screen.getByLabelText("Digite sua pergunta"), "Teste");
    await user.click(screen.getByRole("button", { name: "Enviar pergunta" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Não foi possível obter uma resposta agora. Tente novamente em instantes."
      );
    });
    expect(screen.getByRole("alert")).not.toHaveTextContent("segredo interno");
    expect(screen.queryByText("Buscando a melhor resposta...")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Digite sua pergunta")).toBeEnabled();
  });

  it("bloqueia sugestões durante carga institucional e não envia campo vazio", async () => {
    const user = userEvent.setup();
    let resolveInstitution!: (value: { company_name: string }) => void;
    apiMocks.getInstitution.mockReturnValue(new Promise((resolve) => { resolveInstitution = resolve; }));
    render(<PublicPortal publicSlug="unievangelica-anapolis" />);
    const suggestion = await screen.findByRole("button", { name: faq.question });
    expect(suggestion).toBeDisabled();
    expect(screen.getByLabelText("Digite sua pergunta")).toBeDisabled();
    await user.click(suggestion);
    fireEvent.submit(screen.getByRole("button", { name: "Enviar pergunta" }).closest("form")!);
    expect(apiMocks.streamPublicChat).not.toHaveBeenCalled();
    await act(async () => resolveInstitution({ company_name: "UniEVANGÉLICA" }));
    await user.type(screen.getByLabelText("Digite sua pergunta"), "   ");
    fireEvent.submit(screen.getByRole("button", { name: "Enviar pergunta" }).closest("form")!);
    expect(apiMocks.streamPublicChat).not.toHaveBeenCalled();
  });

  it("anuncia espera, bloqueia envio simultâneo e termina uma única resposta incremental", async () => {
    const user = userEvent.setup();
    let token!: (value: string) => void;
    let done!: () => void;
    apiMocks.streamPublicChat.mockImplementation((_question, _slug, onToken, onDone) => {
      token = onToken; done = onDone; return Promise.resolve();
    });
    render(<PublicPortal publicSlug="unievangelica-anapolis" />);
    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    await user.type(screen.getByLabelText("Digite sua pergunta"), "  Pergunta de teste  ");
    await user.click(screen.getByRole("button", { name: "Enviar pergunta" }));
    expect(screen.getByRole("status")).toHaveTextContent("Buscando a melhor resposta...");
    expect(screen.queryByRole("button", { name: faq.question })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Digite sua pergunta")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Enviar pergunta" }).closest("form")).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("button", { name: "Enviar pergunta" })).toBeDisabled();
    fireEvent.submit(screen.getByLabelText("Digite sua pergunta").closest("form")!);
    await act(async () => token(""));
    expect(screen.getByRole("status")).toBeInTheDocument();
    await act(async () => token("Primeiro "));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    const response = screen.getAllByRole("article", { name: "Resposta do assistente" }).at(-1);
    await act(async () => { token("segundo."); done(); });
    expect(screen.getAllByRole("article", { name: "Resposta do assistente" })).toHaveLength(1);
    expect(response).toHaveTextContent("Primeiro segundo.");
    expect(screen.getByLabelText("Digite sua pergunta")).toBeEnabled();
    expect(apiMocks.streamPublicChat).toHaveBeenCalledOnce();
    expect(apiMocks.streamPublicChat.mock.calls[0].slice(0, 2)).toEqual(["Pergunta de teste", "unievangelica-anapolis"]);
  });

  it("mantém listas e código em Markdown e descarta HTML e destinos executáveis", async () => {
    const user = userEvent.setup();
    apiMocks.streamPublicChat.mockImplementation(async (_question, _slug, token, done) => {
      token("**Ne");
      token("grito**\n\n- Item seguro\n\n```js\nconst texto = '");
      token("teste';\n```\n\n[Seguro](https://example.com) [Inseguro](javascript:alert%281%29)\n\n<script>alert('interno')</script><img src=x onerror=alert(1)>");
      done();
    });
    render(<PublicPortal publicSlug="unievangelica-anapolis" />);
    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    await user.type(screen.getByLabelText("Digite sua pergunta"), "Markdown");
    await user.click(screen.getByRole("button", { name: "Enviar pergunta" }));
    const log = screen.getByRole("log", { name: "Conversa com o assistente" });
    expect(within(log).getByText("Negrito").tagName).toBe("STRONG");
    expect(within(log).getByRole("listitem")).toHaveTextContent("Item seguro");
    expect(log.querySelector("pre code")).toHaveTextContent("const texto = 'teste';");
    expect(within(log).getByRole("region", { name: "Código da resposta" })).toHaveAttribute("tabindex", "0");
    expect(within(log).getByRole("link", { name: "Seguro" })).toHaveAttribute("href", "https://example.com");
    expect(within(log).getByText("Inseguro")).not.toHaveAttribute("href", expect.stringMatching(/javascript:/i));
    expect(log.querySelector("script, img, iframe")).toBeNull();
  });

  it("usa só quatro FAQs e abre Eventos pelo menu expandido sem repetir consultas", async () => {
    const user = userEvent.setup();
    apiMocks.streamPublicChat.mockImplementation(async (_question, _slug, token, done) => { token("Resposta da instituição."); done(); });
    apiMocks.listFaqs.mockResolvedValue(Array.from({ length: 6 }, (_, index) => ({ ...faq, id: `faq-${index}`, question: `Pergunta institucional ${index}` })));
    render(<PublicPortal publicSlug="unievangelica-anapolis" />);
    await screen.findByRole("heading", { name: "UniEVANGÉLICA" });
    const group = screen.getByRole("group", { name: "Perguntas frequentes" });
    expect(within(group).getAllByRole("button", { hidden: true })).toHaveLength(4);
    expect(within(group).getAllByRole("button")).toHaveLength(3);
    expect(screen.queryByText("Pergunta institucional 4")).not.toBeInTheDocument();
    await user.click(within(group).getByRole("button", { name: "Pergunta institucional 0" }));
    expect(apiMocks.streamPublicChat.mock.calls[0].slice(0, 2)).toEqual(["Pergunta institucional 0", "unievangelica-anapolis"]);
    await user.click(screen.getByRole("button", { name: "Abrir menu" }));
    await user.click(screen.getByRole("button", { name: "Eventos" }));
    expect(screen.getByRole("region", { name: "Próximos eventos" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Abrir menu" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Eventos")).toHaveClass("sr-only");
    expect(screen.getByText(publicEvent.title)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Chat" }));
    for (const query of [apiMocks.getInstitution, apiMocks.listFaqs, apiMocks.listEvents]) expect(query).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Abrir menu" })).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Resposta da instituição.")).toBeInTheDocument();
  });
});
