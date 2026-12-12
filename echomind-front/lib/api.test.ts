import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = vi.hoisted(() => ({ getSession: vi.fn(), refreshSession: vi.fn() }));
vi.mock("./supabase", () => ({ supabase: { auth } }));

import {
  configApi,
  documentApi,
  faqApi,
  feedbackApi,
  publicPortalApi,
  streamChat,
  streamPublicChat,
  submitPublicUnanswered,
  type DocumentListResponse,
  type DocumentUploadMetadata,
  type KnowledgeDocument,
} from "./api";

const API_URL = "http://localhost:8000";

function sessionResult(token: string, userId = "admin-1") {
  return { data: { session: { access_token: token, user: { id: userId } } }, error: null };
}

beforeEach(() => {
  auth.getSession.mockReset().mockResolvedValue(sessionResult("token-do-admin"));
  auth.refreshSession.mockReset();
});

it("envia autenticação em todos os clientes legados que aceitam tenant", async () => {
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => jsonResponse({}));
  vi.stubGlobal("fetch", fetchMock);
  try {
    await configApi.getPublic("tenant-a");
    await faqApi.listChatbot("tenant-a");
    await feedbackApi.save({ question: "Pergunta", answer: "Resposta", helpful: true, tenant_id: "tenant-a" });
    fetchMock.mockResolvedValueOnce(new Response("Resposta"));
    await streamChat("Pergunta", "tenant-a", vi.fn(), vi.fn(), vi.fn());
    expect(fetchMock).toHaveBeenCalledTimes(4);
    for (const call of fetchMock.mock.calls) {
      expect(requestHeaders(call).get("Authorization")).toBe("Bearer token-do-admin");
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

const document: KnowledgeDocument = {
  id: "document-1",
  filename: "regulamento.pdf",
  mime_type: "application/pdf",
  size_bytes: 2048,
  sha256: "a".repeat(64),
  status: "ready",
  chunk_count: 3,
  document_type: "regulamento",
  document_number: "42/2026",
  department: null,
  published_at: "2026-08-24",
  valid_until: null,
  error_message: null,
  created_at: "2026-08-24T10:00:00Z",
  updated_at: "2026-08-24T10:01:00Z",
  processed_at: "2026-08-24T10:01:00Z",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function requestHeaders(call: unknown[]): Headers {
  const init = call[1] as RequestInit;
  return new Headers(init.headers);
}

describe("documentApi", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  it("lista, consulta e exclui documentos com método, URL e autorização corretos", async () => {
    const listing: DocumentListResponse = { documents: [document], total: 1 };
    fetchMock
      .mockResolvedValueOnce(jsonResponse(listing))
      .mockResolvedValueOnce(jsonResponse(document))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    await expect(documentApi.list()).resolves.toEqual(listing);
    await expect(documentApi.get("document-1")).resolves.toEqual(document);
    await expect(documentApi.delete("document-1")).resolves.toBeUndefined();

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      `${API_URL}/documents`,
      expect.objectContaining({ method: "GET" })
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      `${API_URL}/documents/document-1`,
      expect.objectContaining({ method: "GET" })
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      `${API_URL}/documents/document-1`,
      expect.objectContaining({ method: "DELETE" })
    );

    for (const call of fetchMock.mock.calls) {
      expect(requestHeaders(call).get("Authorization")).toBe("Bearer token-do-admin");
    }
  });

  it("baixa o original autenticado como blob e expõe a mensagem de original indisponível", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("%PDF bytes", { status: 200, headers: { "Content-Type": "application/pdf" } }))
      .mockResolvedValueOnce(jsonResponse({ detail: "Arquivo original indisponível. Envie o documento novamente." }, 404));

    const blob = await documentApi.downloadOriginal("documento 1");
    await expect(blob.text()).resolves.toBe("%PDF bytes");
    await expect(documentApi.downloadOriginal("documento 1")).rejects.toThrow(
      "Arquivo original indisponível. Envie o documento novamente."
    );

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      `${API_URL}/documents/documento%201/download`,
      expect.objectContaining({ method: "GET" })
    );
    expect(requestHeaders(fetchMock.mock.calls[0]).get("Authorization")).toBe("Bearer token-do-admin");
  });

  it("envia arquivo e metadata permitida em FormData sem definir Content-Type", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(document, 202));
    const file = new File(["conteúdo sintético"], "regulamento.pdf", {
      type: "application/pdf",
    });
    const metadata = {
      document_type: "regulamento",
      document_number: "42/2026",
      department: "Acadêmico",
      published_at: "2026-08-24",
      valid_until: "2027-08-24",
      tenant_id: "tenant-indevido",
    } as DocumentUploadMetadata & { tenant_id: string };

    await expect(documentApi.upload(file, metadata)).resolves.toEqual(document);

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    const headers = new Headers(init?.headers);
    const body = init?.body;

    expect(url).toBe(`${API_URL}/documents/upload`);
    expect(init?.method).toBe("POST");
    expect(headers.get("Authorization")).toBe("Bearer token-do-admin");
    expect(headers.has("Content-Type")).toBe(false);
    expect(body).toBeInstanceOf(FormData);

    const formData = body as FormData;
    expect(formData.get("file")).toBe(file);
    expect(formData.get("document_type")).toBe("regulamento");
    expect(formData.get("document_number")).toBe("42/2026");
    expect(formData.get("department")).toBe("Acadêmico");
    expect(formData.get("published_at")).toBe("2026-08-24");
    expect(formData.get("valid_until")).toBe("2027-08-24");
    expect(formData.has("tenant_id")).toBe(false);
  });

  it("encaminha AbortSignal da listagem ao fetch e permite cancelar a leitura", async () => {
    const controller = new AbortController();
    fetchMock.mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Cancelado", "AbortError")));
    }));
    const request = documentApi.list(controller.signal).catch((error: unknown) => error);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`${API_URL}/documents`, expect.objectContaining({
      method: "GET", signal: controller.signal,
    })));
    expect(requestHeaders(fetchMock.mock.calls[0]).get("Authorization")).toBe("Bearer token-do-admin");
    controller.abort();
    expect(await request).toBeInstanceOf(Error);
    expect(controller.signal.aborted).toBe(true);
    expect(auth.refreshSession).not.toHaveBeenCalled();
  });

  it("consulta somente o limite documental com autenticação e sinal de cancelamento", async () => {
    const limits = { max_document_size_bytes: 2 * 1024 * 1024 };
    const controller = new AbortController();
    fetchMock.mockResolvedValueOnce(jsonResponse(limits));
    await expect(documentApi.uploadLimits(controller.signal)).resolves.toEqual(limits);
    expect(fetchMock).toHaveBeenCalledWith(`${API_URL}/documents/upload-limits`, expect.objectContaining({
      method: "GET", signal: controller.signal,
    }));
    expect(requestHeaders(fetchMock.mock.calls[0]).get("Authorization")).toBe("Bearer token-do-admin");
  });

  it("envia somente o arquivo quando metadata não é informada", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(document, 202));
    const file = new File(["texto"], "norma.txt", { type: "text/plain" });

    await documentApi.upload(file);

    const formData = fetchMock.mock.calls[0][1]?.body as FormData;
    expect(Array.from(formData.keys())).toEqual(["file"]);
  });

  it("renova uma vez para requisições concorrentes rejeitadas com o mesmo token", async () => {
    const listing = { documents: [], total: 0 };
    fetchMock
      .mockResolvedValueOnce(jsonResponse({}, 401))
      .mockResolvedValueOnce(jsonResponse({}, 401))
      .mockResolvedValueOnce(jsonResponse(listing))
      .mockResolvedValueOnce(jsonResponse(listing));
    auth.refreshSession.mockResolvedValueOnce(sessionResult("renovado"));

    await expect(Promise.all([documentApi.list(), documentApi.list()])).resolves.toEqual([listing, listing]);
    expect(auth.refreshSession).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls.map((call) => requestHeaders(call).get("Authorization"))).toEqual([
      "Bearer token-do-admin", "Bearer token-do-admin", "Bearer renovado", "Bearer renovado",
    ]);
  });

  it("usa o token que já foi renovado e encerra a tentativa se outro 401 chegar", async () => {
    auth.getSession
      .mockResolvedValueOnce(sessionResult("token-do-admin"))
      .mockResolvedValueOnce(sessionResult("renovado"));
    fetchMock.mockImplementation(async () => jsonResponse({}, 401));

    await expect(documentApi.list()).rejects.toThrow("Não foi possível validar sua sessão no painel");
    expect(auth.refreshSession).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(requestHeaders(fetchMock.mock.calls[1]).get("Authorization")).toBe("Bearer renovado");
  });

  it("não reenvia uma operação quando a conta muda durante a requisição", async () => {
    auth.getSession
      .mockResolvedValueOnce(sessionResult("token-do-admin"))
      .mockResolvedValueOnce(sessionResult("outra-conta", "admin-2"));
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 401));

    await expect(documentApi.delete("document-1")).rejects.toThrow("Não foi possível validar sua sessão no painel");
    expect(auth.refreshSession).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([
    [422, "Não foi possível concluir a solicitação."],
    [500, "O servidor não conseguiu concluir a solicitação."],
  ])("converte erro HTTP %i em mensagem segura", async (status, expectedMessage) => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ detail: "stack trace e segredo interno" }, status)
    );

    const error = await documentApi.list().catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(expectedMessage);
    expect((error as Error).message).not.toContain("stack trace");
  });
});

describe("publicPortalApi", () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    localStorage.clear();
  });

  it("resolve instituição, FAQs e eventos pelo slug sem enviar tenant ou autenticação", async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({
          public_slug: "unievangelica-anapolis",
          company_name: "UniEVANGÉLICA",
        })
      )
      .mockResolvedValueOnce(jsonResponse([]))
      .mockResolvedValueOnce(jsonResponse([]));

    await publicPortalApi.getInstitution("unievangelica-anapolis");
    await publicPortalApi.listFaqs("unievangelica-anapolis");
    await publicPortalApi.listEvents("unievangelica-anapolis");

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      `${API_URL}/public/unievangelica-anapolis`,
      expect.any(Object)
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      `${API_URL}/public/unievangelica-anapolis/faqs`,
      expect.any(Object)
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      `${API_URL}/public/unievangelica-anapolis/events`,
      expect.any(Object)
    );
    for (const call of fetchMock.mock.calls) {
      const [url, init] = call;
      expect(String(url)).not.toContain("tenant");
      expect(new Headers(init?.headers).has("Authorization")).toBe(false);
    }
  });

  it("envia chat público pelo slug sem tenant_id no corpo", async () => {
    fetchMock.mockResolvedValueOnce(new Response("Resposta pública", { status: 200 }));
    const tokens: string[] = [];
    const onDone = vi.fn();
    const onError = vi.fn();

    await streamPublicChat(
      "Onde fica a biblioteca?",
      "unievangelica-anapolis",
      (token) => tokens.push(token),
      onDone,
      onError
    );

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${API_URL}/public/unievangelica-anapolis/chat`);
    expect(JSON.parse(String(init?.body))).toEqual({
      message: "Onde fica a biblioteca?",
      history: [],
    });
    expect(tokens.join("")).toBe("Resposta pública");
    expect(onDone).toHaveBeenCalledOnce();
    expect(onError).not.toHaveBeenCalled();
  });

  it("envia só as últimas seis mensagens da conversa, sem vazias", async () => {
    fetchMock.mockResolvedValueOnce(new Response("ok", { status: 200 }));
    const turns = Array.from({ length: 8 }, (_, index) => ({
      role: (index % 2 ? "assistant" : "user") as "user" | "assistant",
      content: `mensagem ${index}`,
    }));
    await streamPublicChat("E agora?", "campus", vi.fn(), vi.fn(), vi.fn(), [...turns, { role: "user", content: "  " }]);
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body.history).toHaveLength(6);
    expect(body.history[0]).toEqual({ role: "user", content: "mensagem 2" });
    expect(body.history.at(-1)).toEqual({ role: "assistant", content: "mensagem 7" });
  });

  it("encaminha somente o token pelo slug público, sem autenticação ou texto livre", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await submitPublicUnanswered("instituicao", "a".repeat(43));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(`${API_URL}/public/instituicao/unanswered`);
    expect(JSON.parse(String(init?.body))).toEqual({ token: "a".repeat(43) });
    expect(new Headers(init?.headers).has("Authorization")).toBe(false);
  });
});
