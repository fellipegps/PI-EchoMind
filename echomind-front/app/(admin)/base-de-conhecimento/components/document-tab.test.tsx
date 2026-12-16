import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const documentApiMock = vi.hoisted(() => ({
  uploadLimits: vi.fn(),
  list: vi.fn(),
  upload: vi.fn(),
  delete: vi.fn(),
  downloadOriginal: vi.fn(),
}));

vi.mock("@/lib/api", () => ({
  documentApi: documentApiMock,
}));

import type { DocumentStatus, KnowledgeDocument } from "@/lib/api";

import { DocumentTab } from "./document-tab";

const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function makeDocument(
  status: DocumentStatus,
  id = `document-${status}`,
  overrides: Partial<KnowledgeDocument> = {}
): KnowledgeDocument {
  return {
    id,
    filename: `${id}.pdf`,
    mime_type: "application/pdf",
    size_bytes: 2048,
    sha256: "a".repeat(64),
    status,
    chunk_count: status === "ready" ? 4 : 0,
    document_type: null,
    document_number: null,
    department: null,
    published_at: null,
    valid_until: null,
    error_message: null,
    created_at: "2026-08-24T10:00:00Z",
    updated_at: "2026-08-24T10:01:00Z",
    processed_at: status === "ready" || status === "error" ? "2026-08-24T10:01:00Z" : null,
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

async function renderLoaded(documents: KnowledgeDocument[] = []) {
  documentApiMock.list.mockResolvedValueOnce({ documents, total: documents.length });
  render(<DocumentTab />);
  await screen.findByText(documents.length ? documents[0].filename : "Nenhum documento enviado.");
}

type Listing = { documents: KnowledgeDocument[]; total: number };

function listing(documents: KnowledgeDocument[]): Listing {
  return { documents, total: documents.length };
}

function selectUpload() {
  fireEvent.change(screen.getByLabelText("Selecionar documento"), {
    target: { files: [new File(["texto"], "novo.txt", { type: "text/plain" })] },
  });
  fireEvent.submit(screen.getByRole("form", { name: "Metadados do documento" }));
}

function retryListing() {
  fireEvent.change(screen.getByLabelText("Selecionar documento"), {
    target: { files: [new File(["exe"], "invalido.exe")] },
  });
  fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
}

async function delayedListing(kind: "initial" | "poll" | "manual", documents: KnowledgeDocument[]) {
  vi.useFakeTimers();
  const request = deferred<Listing>();
  if (kind !== "initial") documentApiMock.list.mockResolvedValueOnce(listing(documents));
  documentApiMock.list.mockReturnValueOnce(request.promise);
  const view = render(<DocumentTab />);
  await act(async () => Promise.resolve());
  if (kind === "poll") {
    await act(async () => vi.advanceTimersByTimeAsync(2_000));
  } else if (kind === "manual") {
    retryListing();
  }
  return { request, view, signal: documentApiMock.list.mock.lastCall?.[0] as AbortSignal };
}

describe("DocumentTab", () => {
  beforeEach(() => {
    vi.useRealTimers();
    documentApiMock.list.mockReset();
    documentApiMock.uploadLimits.mockReset().mockResolvedValue({ max_document_size_bytes: 10 * 1024 * 1024 });
    documentApiMock.upload.mockReset();
    documentApiMock.delete.mockReset();
    documentApiMock.downloadOriginal.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("mostra loading inicial e lista vazia após carregar", async () => {
    const listing = deferred<{ documents: KnowledgeDocument[]; total: number }>();
    documentApiMock.list.mockReturnValueOnce(listing.promise);

    render(<DocumentTab />);

    expect(screen.getByRole("status")).toHaveTextContent("Carregando documentos...");

    listing.resolve({ documents: [], total: 0 });

    expect(await screen.findByText("Nenhum documento enviado.")).toBeInTheDocument();
    expect(screen.queryByText("manual-do-aluno.pdf")).not.toBeInTheDocument();
  });

  it("mostra erro seguro de listagem e permite tentar novamente", async () => {
    const user = userEvent.setup();
    const ready = makeDocument("ready", "document-retry");
    documentApiMock.list
      .mockRejectedValueOnce(new Error("detalhe interno"))
      .mockResolvedValueOnce({ documents: [ready], total: 1 });

    render(<DocumentTab />);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não foi possível carregar os documentos."
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent("detalhe interno");

    await user.click(screen.getByRole("button", { name: "Tentar novamente" }));

    expect(await screen.findByText(ready.filename)).toBeInTheDocument();
    expect(documentApiMock.list).toHaveBeenCalledTimes(2);
  });

  it("aceita seleção e drag-and-drop de PDF, TXT e DOCX, um arquivo por vez", async () => {
    const user = userEvent.setup();
    await renderLoaded();
    const input = screen.getByLabelText("Selecionar documento");
    const dropzone = screen.getByTestId("document-dropzone");

    const pdf = new File(["pdf"], "manual.pdf", { type: "application/pdf" });
    await user.upload(input, pdf);
    expect(screen.getByRole("form", { name: "Metadados do documento" })).toHaveTextContent(
      "manual.pdf"
    );

    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    const txt = new File(["texto"], "norma.txt", { type: "text/plain" });
    fireEvent.drop(dropzone, { dataTransfer: { files: [txt] } });
    expect(screen.getByRole("form", { name: "Metadados do documento" })).toHaveTextContent(
      "norma.txt"
    );

    await user.click(screen.getByRole("button", { name: "Cancelar" }));
    const docx = new File(["docx"], "regulamento.docx", { type: DOCX_MIME_TYPE });
    await user.upload(input, docx);
    expect(screen.getByRole("form", { name: "Metadados do documento" })).toHaveTextContent(
      "regulamento.docx"
    );
    expect(input).toHaveAttribute("accept", expect.stringContaining(".txt"));
    expect(input).not.toHaveAttribute("multiple");
  });

  it("rejeita formato, tamanho e seleção múltipla sem chamar upload", async () => {
    await renderLoaded();
    const input = screen.getByLabelText("Selecionar documento");
    const dropzone = screen.getByTestId("document-dropzone");

    const invalid = new File(["executável"], "programa.exe", {
      type: "application/octet-stream",
    });
    fireEvent.change(input, { target: { files: [invalid] } });
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Selecione um arquivo PDF, TXT ou DOCX válido."
    );

    const oversized = new File(["pdf"], "grande.pdf", { type: "application/pdf" });
    Object.defineProperty(oversized, "size", { value: 10 * 1024 * 1024 + 1 });
    fireEvent.change(input, { target: { files: [oversized] } });
    expect(screen.getByRole("alert")).toHaveTextContent("O arquivo deve ter no máximo 10 MB.");

    const first = new File(["a"], "a.txt", { type: "text/plain" });
    const second = new File(["b"], "b.txt", { type: "text/plain" });
    fireEvent.drop(dropzone, { dataTransfer: { files: [first, second] } });
    expect(screen.getByRole("alert")).toHaveTextContent("Envie apenas um arquivo por vez.");
    expect(documentApiMock.upload).not.toHaveBeenCalled();
  });

  it("envia metadata opcional e adiciona imediatamente o retorno pending do upload", async () => {
    const user = userEvent.setup();
    const uploaded = makeDocument("pending", "document-upload", {
      filename: "regulamento.pdf",
      document_type: "regulamento",
      document_number: "42/2026",
      department: "Acadêmico",
      published_at: "2026-08-24",
      valid_until: "2027-08-24",
    });
    documentApiMock.upload.mockResolvedValueOnce(uploaded);
    await renderLoaded();

    const file = new File(["pdf"], "regulamento.pdf", { type: "application/pdf" });
    await user.upload(screen.getByLabelText("Selecionar documento"), file);
    await user.type(screen.getByLabelText("Tipo do documento"), "  regulamento  ");
    await user.type(screen.getByLabelText("Número do documento"), "42/2026");
    await user.type(screen.getByLabelText("Departamento"), "Acadêmico");
    fireEvent.change(screen.getByLabelText("Data de publicação"), {
      target: { value: "2026-08-24" },
    });
    fireEvent.change(screen.getByLabelText("Válido até"), {
      target: { value: "2027-08-24" },
    });

    await user.click(screen.getByRole("button", { name: "Enviar documento" }));

    await waitFor(() => {
      expect(documentApiMock.upload).toHaveBeenCalledWith(file, {
        document_type: "regulamento",
        document_number: "42/2026",
        department: "Acadêmico",
        published_at: "2026-08-24",
        valid_until: "2027-08-24",
      });
    });
    expect(await screen.findByText("Pendente")).toBeInTheDocument();
    expect(screen.getByText(uploaded.filename)).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Metadados do documento" })).not.toBeInTheDocument();
  });

  it("mostra todos os badges, chunk_count e bloqueia exclusão de itens ativos", async () => {
    const documents = [
      makeDocument("pending"),
      makeDocument("processing"),
      makeDocument("ready", "document-ready", { chunk_count: 7 }),
      makeDocument("error"),
    ];
    await renderLoaded(documents);

    const expectations: Array<[KnowledgeDocument, string]> = [
      [documents[0], "Pendente"],
      [documents[1], "Processando"],
      [documents[2], "Pronto"],
      [documents[3], "Erro"],
    ];

    for (const [document, statusLabel] of expectations) {
      const row = screen.getByText(document.filename).closest("tr");
      expect(row).not.toBeNull();
      expect(within(row!).getByText(statusLabel)).toBeInTheDocument();
      expect(within(row!).getByText(String(document.chunk_count))).toBeInTheDocument();
    }

    expect(screen.getByRole("button", { name: `Excluir ${documents[0].filename}` })).toBeDisabled();
    expect(screen.getByRole("button", { name: `Excluir ${documents[1].filename}` })).toBeDisabled();
    expect(screen.getByRole("button", { name: `Excluir ${documents[2].filename}` })).toBeEnabled();
    expect(screen.getByRole("button", { name: `Excluir ${documents[3].filename}` })).toBeEnabled();
  });

  it("mantém polling a cada dois segundos e para quando o documento fica ready", async () => {
    vi.useFakeTimers();
    const pending = makeDocument("pending", "document-poll");
    const processing = makeDocument("processing", "document-poll");
    const ready = makeDocument("ready", "document-poll", { chunk_count: 5 });
    documentApiMock.list
      .mockResolvedValueOnce({ documents: [pending], total: 1 })
      .mockResolvedValueOnce({ documents: [processing], total: 1 })
      .mockResolvedValueOnce({ documents: [ready], total: 1 });

    render(<DocumentTab />);
    await act(async () => Promise.resolve());

    expect(screen.getByText("Pendente")).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(screen.getByText("Processando")).toBeInTheDocument();
    expect(documentApiMock.list).toHaveBeenCalledTimes(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(screen.getByText("Pronto")).toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(documentApiMock.list).toHaveBeenCalledTimes(3);
  });

  it("pausa polling na aba inativa e retoma sem recarregar limites ou perder o rascunho", async () => {
    vi.useFakeTimers();
    const processing = makeDocument("processing", "document-retained");
    const ready = makeDocument("ready", "document-retained", { chunk_count: 5 });
    documentApiMock.list.mockResolvedValueOnce(listing([processing]))
      .mockResolvedValueOnce(listing([ready]));
    const view = render(<DocumentTab active />);
    await act(async () => Promise.resolve());

    const selectedFile = new File(["texto"], "rascunho.txt", { type: "text/plain" });
    fireEvent.change(screen.getByLabelText("Selecionar documento"), { target: { files: [selectedFile] } });
    fireEvent.change(screen.getByLabelText("Tipo do documento"), { target: { value: "Norma acadêmica" } });
    fireEvent.change(screen.getByLabelText("Departamento"), { target: { value: "Secretaria" } });
    await act(async () => vi.advanceTimersByTimeAsync(1_000));

    view.rerender(<DocumentTab active={false} />);
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => vi.advanceTimersByTimeAsync(6_000));
    expect(documentApiMock.list).toHaveBeenCalledOnce();
    expect(documentApiMock.uploadLimits).toHaveBeenCalledOnce();
    expect(screen.getByText(processing.filename)).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Metadados do documento" })).toHaveTextContent("rascunho.txt");
    expect(screen.getByLabelText("Tipo do documento")).toHaveValue("Norma acadêmica");
    expect(screen.getByLabelText("Departamento")).toHaveValue("Secretaria");

    view.rerender(<DocumentTab active />);
    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    expect(documentApiMock.list).toHaveBeenCalledTimes(2);
    expect(documentApiMock.uploadLimits).toHaveBeenCalledOnce();
    expect(screen.getByText("Pronto")).toBeInTheDocument();
    expect(screen.getByLabelText("Tipo do documento")).toHaveValue("Norma acadêmica");
    expect(screen.getByLabelText("Departamento")).toHaveValue("Secretaria");
    expect(screen.getByRole("form", { name: "Metadados do documento" })).toHaveTextContent("rascunho.txt");
    expect(documentApiMock.upload).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    view.unmount();
  });

  it("não rearma polling quando uma resposta em voo chega com a aba inativa", async () => {
    vi.useFakeTimers();
    const processing = makeDocument("processing", "document-background");
    const ready = makeDocument("ready", "document-background");
    const pendingPoll = deferred<Listing>();
    documentApiMock.list.mockResolvedValueOnce(listing([processing]))
      .mockReturnValueOnce(pendingPoll.promise)
      .mockResolvedValueOnce(listing([ready]));
    const view = render(<DocumentTab active />);
    await act(async () => Promise.resolve());
    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    expect(documentApiMock.list).toHaveBeenCalledTimes(2);

    view.rerender(<DocumentTab active={false} />);
    await act(async () => pendingPoll.resolve(listing([processing])));
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => vi.advanceTimersByTimeAsync(6_000));
    expect(documentApiMock.list).toHaveBeenCalledTimes(2);

    view.rerender(<DocumentTab active />);
    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    expect(documentApiMock.list).toHaveBeenCalledTimes(3);
    expect(documentApiMock.uploadLimits).toHaveBeenCalledOnce();
    expect(screen.getByText("Pronto")).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
    view.unmount();
  });

  it("limpa o timer de polling ao desmontar", async () => {
    vi.useFakeTimers();
    const pending = makeDocument("pending", "document-unmount");
    documentApiMock.list.mockResolvedValueOnce({ documents: [pending], total: 1 });

    const view = render(<DocumentTab />);
    await act(async () => Promise.resolve());

    expect(vi.getTimerCount()).toBe(1);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("remove somente após DELETE bem-sucedido e preserva o item quando falha", async () => {
    const user = userEvent.setup();
    const successDocument = makeDocument("ready", "document-delete-success");
    const failureDocument = makeDocument("error", "document-delete-failure");
    const deletion = deferred<void>();
    documentApiMock.delete
      .mockReturnValueOnce(deletion.promise)
      .mockRejectedValueOnce(new Error("segredo interno"));
    await renderLoaded([successDocument, failureDocument]);

    await user.click(
      screen.getByRole("button", { name: `Excluir ${successDocument.filename}` })
    );
    expect(screen.getByText(successDocument.filename)).toBeInTheDocument();

    deletion.resolve();
    await waitFor(() => {
      expect(screen.queryByText(successDocument.filename)).not.toBeInTheDocument();
    });

    await user.click(
      screen.getByRole("button", { name: `Excluir ${failureDocument.filename}` })
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Não foi possível excluir o documento."
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent("segredo interno");
    expect(screen.getByText(failureDocument.filename)).toBeInTheDocument();
    expect(documentApiMock.delete).toHaveBeenNthCalledWith(1, successDocument.id);
    expect(documentApiMock.delete).toHaveBeenNthCalledWith(2, failureDocument.id);
  });

  it.each([
    ["initial", "success"], ["initial", "error"],
    ["poll", "success"], ["poll", "error"],
    ["manual", "success"], ["manual", "error"],
  ] as const)("preserva upload concluído antes da resposta antiga de %s (%s)", async (kind, outcome) => {
    const existing = makeDocument(kind === "poll" ? "processing" : "ready", "existing");
    const uploaded = makeDocument("pending", "uploaded");
    const upload = deferred<KnowledgeDocument>();
    documentApiMock.upload.mockReturnValueOnce(upload.promise);
    const old = await delayedListing(kind, [existing]);

    selectUpload();
    await act(async () => upload.resolve(uploaded));
    expect(screen.getByText(uploaded.filename)).toBeInTheDocument();
    await act(async () => {
      if (outcome === "success") old.request.resolve(listing(kind === "initial" ? [] : [existing]));
      else old.request.reject(new Error("erro antigo"));
    });

    expect(screen.getByText(uploaded.filename)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(old.signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
  });

  it.each(["success", "error"])("preserva DELETE concluído antes do polling antigo (%s)", async (outcome) => {
    const active = makeDocument("processing", "active");
    const removed = makeDocument("ready", "removed");
    const deletion = deferred<void>();
    documentApiMock.delete.mockReturnValueOnce(deletion.promise);
    const old = await delayedListing("poll", [active, removed]);

    fireEvent.click(screen.getByRole("button", { name: `Excluir ${removed.filename}` }));
    expect(screen.getByText(removed.filename)).toBeInTheDocument();
    await act(async () => deletion.resolve());
    expect(screen.queryByText(removed.filename)).not.toBeInTheDocument();
    await act(async () => {
      if (outcome === "success") old.request.resolve(listing([active, removed]));
      else old.request.reject(new Error("erro antigo"));
    });

    expect(screen.queryByText(removed.filename)).not.toBeInTheDocument();
    expect(screen.getByText(active.filename)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(old.signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
  });

  it.each([
    ["upload", "success"], ["upload", "error"],
    ["delete", "success"], ["delete", "error"],
  ] as const)("preserva erro recente de %s após resposta antiga (%s)", async (mutation, outcome) => {
    const active = makeDocument("processing", "active");
    const ready = makeDocument("ready", "ready");
    const old = await delayedListing("poll", [active, ready]);
    const failure = deferred<never>();
    if (mutation === "upload") {
      documentApiMock.upload.mockReturnValueOnce(failure.promise);
      selectUpload();
    } else {
      documentApiMock.delete.mockReturnValueOnce(failure.promise);
      fireEvent.click(screen.getByRole("button", { name: `Excluir ${ready.filename}` }));
    }
    await act(async () => failure.reject(new Error("falha recente")));
    const expected = mutation === "upload" ? "Não foi possível enviar o documento." : "Não foi possível excluir o documento.";
    expect(screen.getByRole("alert")).toHaveTextContent(expected);
    await act(async () => {
      if (outcome === "success") old.request.resolve(listing([active, ready]));
      else old.request.reject(new Error("erro antigo"));
    });
    expect(screen.getByRole("alert")).toHaveTextContent(expected);
    expect(screen.getByText(ready.filename)).toBeInTheDocument();
  });

  it.each(["success", "error"])("atualização manual prevalece sobre polling antigo (%s)", async (outcome) => {
    const active = makeDocument("processing", "active");
    const otherActive = makeDocument("pending", "other-active");
    const ready = makeDocument("ready", active.id);
    const old = await delayedListing("poll", [active, otherActive]);
    const manual = deferred<Listing>();
    documentApiMock.list.mockReturnValueOnce(manual.promise);
    retryListing();
    await act(async () => manual.resolve(listing([ready, otherActive])));
    expect(screen.getByText("Pronto")).toBeInTheDocument();
    await act(async () => {
      if (outcome === "success") old.request.resolve(listing([active, otherActive]));
      else old.request.reject(new Error("erro antigo"));
    });
    expect(screen.getByText("Pronto")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(old.signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
  });

  it.each(["success", "error"])("a última atualização manual vence a anterior (%s)", async (outcome) => {
    const ready = makeDocument("ready", "latest");
    const old = await delayedListing("manual", []);
    const latest = deferred<Listing>();
    documentApiMock.list.mockReturnValueOnce(latest.promise);
    retryListing();
    await act(async () => latest.resolve(listing([ready])));
    await act(async () => {
      if (outcome === "success") old.request.resolve(listing([makeDocument("processing", "stale")]));
      else old.request.reject(new Error("erro antigo"));
    });
    expect(screen.getByText(ready.filename)).toBeInTheDocument();
    expect(screen.queryByText("stale.pdf")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["success", "error"])("resposta antiga não encerra loading da atualização manual pendente (%s)", async (outcome) => {
    const old = await delayedListing("initial", []);
    const latest = deferred<Listing>();
    documentApiMock.list.mockReturnValueOnce(latest.promise);
    retryListing();
    await act(async () => {
      if (outcome === "success") old.request.resolve(listing([]));
      else old.request.reject(new Error("erro antigo"));
    });
    expect(screen.getByRole("status")).toHaveTextContent("Carregando documentos...");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await act(async () => latest.reject(new Error("erro atual")));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível carregar os documentos.");
  });

  it.each(["upload", "delete"])("pausa polling enquanto %s está pendente e retoma após concluir", async (mutation) => {
    vi.useFakeTimers();
    const active = makeDocument("processing", "active");
    const ready = makeDocument("ready", "ready");
    documentApiMock.list.mockResolvedValueOnce(listing([active, ready]));
    render(<DocumentTab />);
    await act(async () => Promise.resolve());
    const upload = deferred<KnowledgeDocument>();
    const deletion = deferred<void>();
    if (mutation === "upload") {
      documentApiMock.upload.mockReturnValueOnce(upload.promise);
      selectUpload();
    } else {
      documentApiMock.delete.mockReturnValueOnce(deletion.promise);
      fireEvent.click(screen.getByRole("button", { name: `Excluir ${ready.filename}` }));
    }
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => vi.advanceTimersByTimeAsync(6_000));
    expect(documentApiMock.list).toHaveBeenCalledOnce();
    expect(screen.getByText(ready.filename)).toBeInTheDocument();
    await act(async () => {
      if (mutation === "upload") upload.resolve(makeDocument("pending", "uploaded"));
      else deletion.resolve();
    });
    expect(vi.getTimerCount()).toBe(1);
  });

  it("mantém apenas um polling pendente e retoma após erro atual", async () => {
    const active = makeDocument("processing", "active");
    const old = await delayedListing("poll", [active]);
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(documentApiMock.list).toHaveBeenCalledTimes(2);
    await act(async () => old.request.reject(new Error("erro atual")));
    expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível atualizar o processamento dos documentos.");
    expect(vi.getTimerCount()).toBe(1);
    documentApiMock.list.mockResolvedValueOnce(listing([makeDocument("ready", active.id)]));
    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    expect(screen.getByText("Pronto")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["upload", "success"], ["upload", "error"],
    ["delete", "success"], ["delete", "error"],
  ] as const)("erro de %s antigo não substitui a operação mais recente (%s)", async (older, outcome) => {
    vi.useFakeTimers();
    const ready = makeDocument("ready", "ready");
    const active = makeDocument("processing", "active");
    documentApiMock.list.mockResolvedValueOnce(listing([active, ready]));
    const upload = deferred<KnowledgeDocument>();
    const deletion = deferred<void>();
    documentApiMock.upload.mockReturnValueOnce(upload.promise);
    documentApiMock.delete.mockReturnValueOnce(deletion.promise);
    render(<DocumentTab />);
    await act(async () => Promise.resolve());
    const remove = () => fireEvent.click(screen.getByRole("button", { name: `Excluir ${ready.filename}` }));
    if (older === "upload") {
      selectUpload();
      remove();
    } else {
      remove();
      selectUpload();
    }
    await act(async () => {
      if (older === "upload") {
        if (outcome === "success") deletion.resolve();
        else deletion.reject(new Error("erro atual"));
      } else {
        if (outcome === "success") upload.resolve(makeDocument("pending", "uploaded"));
        else upload.reject(new Error("erro atual"));
      }
    });
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => {
      if (older === "upload") upload.reject(new Error("erro antigo"));
      else deletion.reject(new Error("erro antigo"));
    });
    if (outcome === "success") {
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
      if (older === "upload") expect(screen.queryByText(ready.filename)).not.toBeInTheDocument();
      else expect(screen.getByText("uploaded.pdf")).toBeInTheDocument();
    } else {
      expect(screen.getByRole("alert")).toHaveTextContent(older === "upload"
        ? "Não foi possível excluir o documento." : "Não foi possível enviar o documento.");
      expect(screen.getByText(ready.filename)).toBeInTheDocument();
    }
    expect(vi.getTimerCount()).toBe(1);
  });

  it.each([
    ["initial", "success"], ["initial", "error"],
    ["poll", "success"], ["poll", "error"],
    ["manual", "success"], ["manual", "error"],
  ] as const)("cancela %s no unmount sem reativar polling com resposta tardia (%s)", async (kind, outcome) => {
    const active = makeDocument("processing", "active");
    const old = await delayedListing(kind, [active]);
    old.view.unmount();
    expect(old.signal.aborted).toBe(true);
    await act(async () => {
      if (outcome === "success") old.request.resolve(listing([active]));
      else old.request.reject(new Error("erro tardio"));
    });
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => vi.advanceTimersByTimeAsync(4_000));
    expect(documentApiMock.list).toHaveBeenCalledTimes(kind === "initial" ? 1 : 2);
  });

  it("invalida a primeira montagem ao repetir efeitos no StrictMode", async () => {
    vi.useFakeTimers();
    const old = deferred<Listing>();
    const latest = deferred<Listing>();
    documentApiMock.list.mockReturnValueOnce(old.promise).mockReturnValueOnce(latest.promise);
    const view = render(<StrictMode><DocumentTab /></StrictMode>);
    expect(documentApiMock.list).toHaveBeenCalledTimes(2);
    expect(documentApiMock.list.mock.calls[0][0].aborted).toBe(true);
    await act(async () => latest.resolve(listing([makeDocument("ready", "latest")])));
    await act(async () => old.resolve(listing([makeDocument("processing", "stale")])));
    expect(screen.getByText("latest.pdf")).toBeInTheDocument();
    expect(screen.queryByText("stale.pdf")).not.toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
    view.unmount();
  });

  it.each([2, 20])("usa o limite de %i MB do servidor, aceita igualdade e rejeita um byte acima", async (limitMb) => {
    documentApiMock.uploadLimits.mockResolvedValueOnce({ max_document_size_bytes: limitMb * 1024 * 1024 });
    documentApiMock.upload.mockResolvedValueOnce(makeDocument("pending", "at-limit"));
    await renderLoaded();
    expect(screen.getByText(new RegExp(`Limite de ${limitMb} MB`))).toBeInTheDocument();
    const file = new File(["texto"], "limite.txt", { type: "text/plain" });
    Object.defineProperty(file, "size", { value: limitMb * 1024 * 1024 });
    fireEvent.change(screen.getByLabelText("Selecionar documento"), { target: { files: [file] } });
    fireEvent.submit(screen.getByRole("form", { name: "Metadados do documento" }));
    await screen.findByText("at-limit.pdf");
    expect(documentApiMock.upload).toHaveBeenCalledWith(file, {});

    const oversized = new File(["texto"], "excesso.txt", { type: "text/plain" });
    Object.defineProperty(oversized, "size", { value: limitMb * 1024 * 1024 + 1 });
    fireEvent.drop(screen.getByTestId("document-dropzone"), { dataTransfer: { files: [oversized] } });
    expect(screen.getByRole("alert")).toHaveTextContent(`O arquivo deve ter no máximo ${limitMb} MB.`);
    expect(documentApiMock.upload).toHaveBeenCalledOnce();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
  });

  it("aguarda o limite antes de habilitar envio, independentemente da listagem", async () => {
    const limits = deferred<{ max_document_size_bytes: number }>();
    documentApiMock.uploadLimits.mockReturnValueOnce(limits.promise);
    await renderLoaded();
    expect(screen.getByLabelText("Selecionar documento")).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Selecionar documento"), {
      target: { files: [new File(["texto"], "norma.txt", { type: "text/plain" })] },
    });
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(documentApiMock.upload).not.toHaveBeenCalled();
    await act(async () => limits.resolve({ max_document_size_bytes: 2 * 1024 * 1024 }));
    expect(screen.getByLabelText("Selecionar documento")).toBeEnabled();
  });

  it("falha de configuração bloqueia envio e permite recarregar sem bloquear exclusão", async () => {
    documentApiMock.uploadLimits.mockRejectedValueOnce(new Error("detalhe privado"));
    const ready = makeDocument("ready", "existing");
    documentApiMock.delete.mockResolvedValueOnce(undefined);
    await renderLoaded([ready]);
    expect(await screen.findByRole("alert")).toHaveTextContent("Não foi possível carregar o limite de upload.");
    expect(screen.getByRole("alert")).not.toHaveTextContent("detalhe privado");
    expect(screen.getByLabelText("Selecionar documento")).toBeDisabled();
    expect(screen.queryByText(/Limite de 10 MB/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: `Excluir ${ready.filename}` }));
    await waitFor(() => expect(screen.queryByText(ready.filename)).not.toBeInTheDocument());
    expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível carregar o limite de upload.");
    documentApiMock.uploadLimits.mockResolvedValueOnce({ max_document_size_bytes: 20 * 1024 * 1024 });
    fireEvent.click(screen.getByRole("button", { name: "Recarregar limite" }));
    await waitFor(() => expect(screen.getByLabelText("Selecionar documento")).toBeEnabled());
    expect(screen.getByText(/Limite de 20 MB/)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(documentApiMock.list).toHaveBeenCalledOnce();
  });

  it.each([0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, undefined])("trata limite inválido %s como falha sem fallback", async (invalidLimit) => {
    documentApiMock.uploadLimits.mockResolvedValueOnce({ max_document_size_bytes: invalidLimit });
    await renderLoaded();
    expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível carregar o limite de upload.");
    expect(screen.getByLabelText("Selecionar documento")).toBeDisabled();
    expect(documentApiMock.upload).not.toHaveBeenCalled();
  });

  it("polling não apaga falha do limite nem habilita envio por conta própria", async () => {
    vi.useFakeTimers();
    documentApiMock.uploadLimits.mockRejectedValueOnce(new Error("indisponível"));
    documentApiMock.list.mockResolvedValueOnce(listing([makeDocument("processing", "active")]))
      .mockResolvedValueOnce(listing([makeDocument("ready", "active")]));
    render(<DocumentTab />);
    await act(async () => Promise.resolve());
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    expect(screen.getByText("Pronto")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível carregar o limite de upload.");
    expect(screen.getByLabelText("Selecionar documento")).toBeDisabled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("descarta limite de montagem antiga no StrictMode", async () => {
    const oldLimits = deferred<{ max_document_size_bytes: number }>();
    const latestLimits = deferred<{ max_document_size_bytes: number }>();
    documentApiMock.uploadLimits.mockReturnValueOnce(oldLimits.promise).mockReturnValueOnce(latestLimits.promise);
    documentApiMock.list.mockResolvedValue(listing([]));
    const view = render(<StrictMode><DocumentTab /></StrictMode>);
    const oldSignal = documentApiMock.uploadLimits.mock.calls[0][0] as AbortSignal;
    expect(oldSignal.aborted).toBe(true);
    await act(async () => latestLimits.resolve({ max_document_size_bytes: 2 * 1024 * 1024 }));
    await act(async () => oldLimits.resolve({ max_document_size_bytes: 20 * 1024 * 1024 }));
    expect(screen.getByText(/Limite de 2 MB/)).toBeInTheDocument();
    expect(screen.queryByText(/Limite de 20 MB/)).not.toBeInTheDocument();
    view.unmount();
    expect(documentApiMock.uploadLimits).toHaveBeenCalledTimes(2);
  });

  it("cancela a consulta do limite ao desmontar e ignora falha tardia", async () => {
    const limits = deferred<{ max_document_size_bytes: number }>();
    documentApiMock.uploadLimits.mockReturnValueOnce(limits.promise);
    documentApiMock.list.mockResolvedValueOnce(listing([]));
    const view = render(<DocumentTab />);
    const signal = documentApiMock.uploadLimits.mock.calls[0][0] as AbortSignal;
    view.unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => limits.reject(new Error("erro após unmount")));
    expect(documentApiMock.uploadLimits).toHaveBeenCalledOnce();
  });
  it("abre seleção uma única vez por Enter ou Espaço no botão nativo", async () => {
    const user = userEvent.setup();
    await renderLoaded();
    const input = screen.getByLabelText("Selecionar documento");
    const open = vi.spyOn(input, "click").mockImplementation(() => {});
    const button = screen.getByRole("button", { name: "Selecionar documento" });
    button.focus();
    await user.keyboard("{Enter}");
    expect(open).toHaveBeenCalledTimes(1);
    await user.keyboard(" ");
    expect(open).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("document-dropzone")).toHaveAttribute("role", "group");
    open.mockRestore();
  });

  it("bloqueia campos, seleção, cancelamento e envio repetido enquanto upload está pendente", async () => {
    const user = userEvent.setup();
    const upload = deferred<KnowledgeDocument>();
    documentApiMock.upload.mockReturnValueOnce(upload.promise);
    await renderLoaded();
    const file = new File(["documento sintético"], "teste.txt", { type: "text/plain" });
    await user.upload(screen.getByLabelText("Selecionar documento"), file);
    await user.type(screen.getByLabelText("Tipo do documento"), "  norma  ");
    await user.type(screen.getByLabelText("Departamento"), "   ");
    const form = screen.getByRole("form", { name: "Metadados do documento" });
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(documentApiMock.upload).toHaveBeenCalledTimes(1);
    expect(documentApiMock.upload).toHaveBeenCalledWith(file, { document_type: "norma" });
    expect(form).toHaveAttribute("aria-busy", "true");
    expect(within(form).getByRole("status")).toHaveTextContent("Enviando documento. Aguarde a conclusão.");
    for (const label of ["Tipo do documento", "Número do documento", "Departamento", "Data de publicação", "Válido até"]) {
      expect(screen.getByLabelText(label)).toBeDisabled();
    }
    expect(screen.getByLabelText("Selecionar documento")).toBeDisabled();
    expect(within(form).getByRole("button", { name: "Cancelar" })).toBeDisabled();
    expect(within(form).getByRole("button", { name: "Enviando..." })).toBeDisabled();
    await act(async () => upload.resolve(makeDocument("pending", "new-pending")));
    expect(await screen.findByText("new-pending.pdf")).toBeInTheDocument();
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(documentApiMock.list).toHaveBeenCalledTimes(1);
  });

  it("baixa o arquivo original ao clicar no nome, com sublinhado no hover", async () => {
    const user = userEvent.setup();
    const document = makeDocument("ready", "regulamento");
    const blob = new Blob(["%PDF original"], { type: "application/pdf" });
    documentApiMock.downloadOriginal.mockResolvedValueOnce(blob);
    const createObjectURL = vi.fn(() => "blob:original");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await renderLoaded([document]);

    const nameButton = screen.getByRole("button", { name: `Baixar ${document.filename}` });
    expect(nameButton).toHaveClass("hover:underline");
    await user.click(nameButton);

    await waitFor(() => expect(clickSpy).toHaveBeenCalledTimes(1));
    const anchor = clickSpy.mock.contexts[0] as HTMLAnchorElement;
    expect(documentApiMock.downloadOriginal).toHaveBeenCalledWith(document.id);
    expect(createObjectURL).toHaveBeenCalledWith(blob);
    expect(anchor.download).toBe(document.filename);
    expect(anchor.href).toBe("blob:original");
    await waitFor(() => expect(revokeObjectURL).toHaveBeenCalledWith("blob:original"));
    clickSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  it("mostra erro seguro quando o original não pode ser baixado", async () => {
    const user = userEvent.setup();
    const document = makeDocument("ready", "antigo");
    documentApiMock.downloadOriginal
      .mockRejectedValueOnce(new Error("Arquivo original indisponível. Envie o documento novamente."))
      .mockRejectedValueOnce(new Error("segredo interno"));
    await renderLoaded([document]);

    const nameButton = screen.getByRole("button", { name: `Baixar ${document.filename}` });
    await user.click(nameButton);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Arquivo original indisponível. Envie o documento novamente."
    );

    await user.click(nameButton);
    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Não foi possível baixar o documento.");
    });
    expect(screen.getByRole("alert")).not.toHaveTextContent("segredo interno");
  });

});
