import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getConfig: vi.fn(), listEvents: vi.fn(),
  getUser: vi.fn(), listChatbot: vi.fn(), streamChat: vi.fn(), success: vi.fn(), error: vi.fn(),
}));
vi.mock("@/lib/supabase", () => ({ supabase: { auth: { getUser: mocks.getUser } } }));
vi.mock("@/lib/api", () => ({
  streamChat: mocks.streamChat, faqApi: { listChatbot: mocks.listChatbot },
  configApi: { get: mocks.getConfig }, publicPortalApi: { listEvents: mocks.listEvents },
}));
vi.mock("../../(public)/components/public-campus-navigator", () => ({
  PublicCampusNavigator: ({ publicSlug }: { publicSlug: string }) => <p>Mapa de {publicSlug}</p>,
}));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));
import ChatbotTest from "./page";

const selected = ["Documentos?", "Portal?", "Calendário?", "Matrícula?"].map((question, id) => ({
  id: String(id), question, show_in_chatbot: true,
}));

describe("Agente administrativo — contrato DS-15", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: "authenticated-user-id" } } });
    mocks.listChatbot.mockResolvedValue([]);
    mocks.streamChat.mockResolvedValue(undefined);
  });

  it("mantém Limpar no cabeçalho do ambiente de teste, dentro do chat", async () => {
    await act(async () => { render(<ChatbotTest />); });
    const label = screen.getByRole("heading", { level: 2, name: "Ambiente de teste" });
    const clear = screen.getByRole("button", { name: "Limpar" });
    expect(label.closest("header")).toContainElement(clear);
    expect(screen.getByRole("log").closest('[data-slot="card"]')).toContainElement(clear);
  });

  it("usa os três atalhos do portal sem perder o rascunho nem enviar a pergunta", async () => {
    const user = userEvent.setup();
    mocks.getConfig.mockResolvedValue({ public_slug: "instituicao", company_name: "Faculdade" });
    mocks.listEvents.mockResolvedValue([]);
    render(<ChatbotTest />);
    await user.type(screen.getByLabelText("Mensagem para o agente"), "Minha pergunta");
    expect(mocks.getConfig).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Eventos" }));
    expect(await screen.findByText("Nenhum evento programado no momento.")).toBeInTheDocument();
    expect(mocks.listEvents).toHaveBeenCalledWith("instituicao");
    expect(screen.getByRole("button", { name: "Limpar" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Locais" }));
    expect(screen.getByText("Mapa de instituicao")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Chat" }));
    expect(screen.getByLabelText("Mensagem para o agente")).toHaveValue("Minha pergunta");
    expect(mocks.getConfig).toHaveBeenCalledOnce();
    expect(mocks.streamChat).not.toHaveBeenCalled();
  });

  it("permite tentar a prévia novamente se a configuração falhar e mantém o chat disponível", async () => {
    const user = userEvent.setup();
    mocks.getConfig.mockRejectedValueOnce(new Error("detalhes internos"))
      .mockResolvedValueOnce({ public_slug: "instituicao", company_name: "Faculdade" });
    mocks.listEvents.mockResolvedValue([]);
    render(<ChatbotTest />);
    await user.click(screen.getByRole("button", { name: "Eventos" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível acessar o portal");
    expect(mocks.listEvents).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Chat" }));
    expect(screen.getByLabelText("Mensagem para o agente")).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Eventos" }));
    expect(await screen.findByText("Nenhum evento programado no momento.")).toBeInTheDocument();
    expect(mocks.listEvents).toHaveBeenCalledWith("instituicao");
  });

  it("desce três FAQs visíveis a cada 10 s, alternando a quarta e voltando ao início", async () => {
    mocks.listChatbot.mockResolvedValue([
      { id: "hidden", question: "Oculta?", show_in_chatbot: false },
      ...selected,
      { id: "extra", question: "Quinta?", show_in_chatbot: true },
    ]);
    vi.useFakeTimers();
    try {
      await act(async () => { render(<ChatbotTest />); });
      expect(mocks.listChatbot).toHaveBeenCalledWith("authenticated-user-id");
      const visible = () => within(screen.getByRole("group", { name: "Perguntas frequentes" }))
        .getAllByRole("button").map((button) => button.textContent);
      const initial = ["Portal?", "Documentos?", "Matrícula?"];
      expect(visible()).toEqual(initial);
      act(() => { vi.advanceTimersByTime(9_999); });
      expect(visible()).toEqual(initial);
      act(() => { vi.advanceTimersByTime(1); });
      expect(visible()).toEqual(["Calendário?", "Portal?", "Documentos?"]);
      act(() => { vi.advanceTimersByTime(10_000); });
      expect(visible()).toEqual(["Matrícula?", "Calendário?", "Portal?"]);
      act(() => { vi.advanceTimersByTime(10_000); });
      expect(visible()).toEqual(["Documentos?", "Matrícula?", "Calendário?"]);
      act(() => { vi.advanceTimersByTime(10_000); });
      expect(visible()).toEqual(initial);
      expect(mocks.listChatbot).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it("preenche a pergunta sem enviar, permite editar e atualiza as sugestões após limpar", async () => {
    const user = userEvent.setup();
    mocks.listChatbot.mockResolvedValueOnce(selected).mockResolvedValueOnce([selected[2]]);
    render(<ChatbotTest />);
    const input = screen.getByLabelText("Mensagem para o agente");
    await user.click(await screen.findByRole("button", { name: "Portal?" }));
    expect(input).toHaveValue("Portal?");
    expect(input).toHaveFocus();
    expect(mocks.streamChat).not.toHaveBeenCalled();
    await user.keyboard("{End}{Backspace} do aluno?");
    await user.click(screen.getByRole("button", { name: "Enviar mensagem" }));
    expect(mocks.streamChat.mock.calls[0][0]).toBe("Portal do aluno?");
    expect(screen.queryByRole("group", { name: "Perguntas frequentes" })).toBeNull();
    act(() => mocks.streamChat.mock.calls[0][3]());
    await user.click(screen.getByRole("button", { name: "Limpar" }));
    const group = await screen.findByRole("group", { name: "Perguntas frequentes" });
    expect(within(group).getAllByRole("button")).toHaveLength(1);
    expect(group).toHaveTextContent("Calendário?");
  });

  it("mantém o envio manual disponível mesmo se a consulta de FAQs falhar", async () => {
    mocks.listChatbot.mockRejectedValueOnce(new Error("Indisponível"));
    const user = userEvent.setup();
    await act(async () => { render(<ChatbotTest />); });
    expect(screen.getByRole("img", { name: "EchoMind" })).toBeInTheDocument();
    expect(screen.getByText("Faça uma pergunta")).toBeInTheDocument();
    expect(screen.queryByText("O que temos para hoje?")).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Perguntas frequentes" })).toBeNull();
    await user.type(screen.getByLabelText("Mensagem para o agente"), "Olá{Enter}");
    expect(mocks.streamChat).toHaveBeenCalledOnce();
  });

  it("ignora entrada vazia e aguarda contexto autenticado inclusive por Enter", async () => {
    const user = userEvent.setup();
    let resolveUser!: (value: unknown) => void;
    mocks.getUser.mockReturnValue(new Promise(resolve => { resolveUser = resolve; }));
    render(<ChatbotTest />);
    const input = screen.getByLabelText("Mensagem para o agente");
    await user.type(input, "   {Enter}");
    await user.clear(input);
    await user.type(input, "Pergunta{Enter}");
    expect(mocks.streamChat).not.toHaveBeenCalled();
    expect(mocks.listChatbot).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Enviar mensagem" })).toBeDisabled();
    await act(async () => resolveUser({ data: { user: { id: "authenticated-user-id" } } }));
    await user.keyboard("{Shift>}{Enter}{/Shift}");
    expect(mocks.streamChat).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(mocks.streamChat).toHaveBeenCalledWith("Pergunta", "authenticated-user-id", expect.any(Function), expect.any(Function), expect.any(Function), []);
  });

  it("envia pelo botão e associa o estado da resposta ao campo de mensagem", async () => {
    const user = userEvent.setup();
    render(<ChatbotTest />);
    const input = screen.getByRole("textbox", { name: "Mensagem para o agente" });
    const send = screen.getByRole("button", { name: "Enviar mensagem" });
    expect(input).toHaveAccessibleDescription(/Enter/);
    await user.type(input, "Qual é o horário?");
    await user.click(send);

    expect(mocks.streamChat).toHaveBeenCalledOnce();
    expect(screen.getByRole("log")).toHaveTextContent("Você: Qual é o horário?");
    expect(input).toHaveValue("");
    expect(input).toHaveAccessibleDescription(/Aguardando/);
    expect(send).toHaveAttribute("aria-busy", "true");

    const [, , token, done] = mocks.streamChat.mock.calls[0];
    act(() => token("Às 9h."));
    expect(input).toHaveAccessibleDescription(/Recebendo/);
    act(() => done());
    expect(screen.getByRole("log")).toHaveTextContent("Agente: Às 9h.");
    expect(send).toHaveAttribute("aria-busy", "false");
    expect(input).toHaveAccessibleDescription(/Enter/);
  });

  it("acumula tokens uma vez, ignora vazio, bloqueia envio pendente e libera ao concluir", async () => {
    const user = userEvent.setup();
    render(<ChatbotTest />);
    await user.type(screen.getByLabelText("Mensagem para o agente"), "  Olá  {Enter}");
    const [, , token, done] = mocks.streamChat.mock.calls[0];
    const log = screen.getByRole("log", { name: "Conversa de teste" });
    act(() => token(""));
    expect(within(log).queryByText("Agente:")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Aguardando a primeira resposta");
    expect(screen.getByLabelText("Mensagem para o agente")).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Enviar mensagem" }));
    expect(mocks.streamChat).toHaveBeenCalledTimes(1);
    act(() => { token("Resposta"); token(" parcial\n"); token("final"); });
    expect(within(log).getAllByText("Agente:")).toHaveLength(1);
    expect(log).toHaveTextContent("Resposta parcial final");
    expect(screen.getByRole("status")).toHaveTextContent("Recebendo resposta");
    act(() => done());
    expect(screen.getByLabelText("Mensagem para o agente")).toBeEnabled();
  });

  it("renderiza Markdown sem HTML bruto, conversa no resize e limpeza somente local", async () => {
    const user = userEvent.setup();
    render(<ChatbotTest />);
    await user.type(screen.getByLabelText("Mensagem para o agente"), "Teste{Enter}");
    const [, , token, done] = mocks.streamChat.mock.calls[0];
    const longWord = "SemEspacos".repeat(100);
    const text = '<img src=x onerror=alert(1)>\n\n**texto** ' + longWord;
    act(() => { token(text); done(); });
    const log = screen.getByRole("log");
    expect(log.querySelector("strong")).toHaveTextContent("texto");
    expect(log.textContent).not.toContain("**");
    expect(log.textContent).toContain(longWord);
    expect(log.querySelector("img, script")).toBeNull();
    act(() => window.dispatchEvent(new Event("resize")));
    expect(log.querySelector("strong")).toHaveTextContent("texto");
    await user.click(screen.getByRole("button", { name: "Limpar" }));
    expect(log).toHaveTextContent("Nenhuma mensagem enviada ainda.");
    expect(mocks.streamChat).toHaveBeenCalledTimes(1);
    expect(mocks.success).toHaveBeenCalledWith("Conversa reiniciada");
  });

  it("mostra endereços da resposta como links que abrem em nova aba", async () => {
    const user = userEvent.setup();
    render(<ChatbotTest />);
    await user.type(screen.getByLabelText("Mensagem para o agente"), "Edital{Enter}");
    const [, , token, done] = mocks.streamChat.mock.calls[0];
    act(() => { token("Veja https://teste.local/edital.pdf."); done(); });
    const link = screen.getByRole("link", { name: "https://teste.local/edital.pdf" });
    expect(link).toHaveAttribute("href", "https://teste.local/edital.pdf");
    expect(link).toHaveAttribute("target", "_blank");
    expect(screen.getByRole("log")).toHaveTextContent("Veja https://teste.local/edital.pdf.");
  });

  it("encerra loading no erro e comunica pelo toast, fora da conversa", async () => {
    const user = userEvent.setup();
    render(<ChatbotTest />);
    await user.type(screen.getByLabelText("Mensagem para o agente"), "Teste{Enter}");
    const error = mocks.streamChat.mock.calls[0][4];
    act(() => error(new Error("docker: indisponível")));
    expect(mocks.error).toHaveBeenCalledWith("A IA não retornou resposta. Verifique a conexão com o servidor.", { duration: 6000 });
    expect(screen.getByRole("log")).not.toHaveTextContent("docker");
    expect(screen.getByLabelText("Mensagem para o agente")).toBeEnabled();
    expect(screen.getByRole("status")).not.toHaveTextContent("Recebendo");
  });
});
