/**
 * lib/api.ts
 * Camada de serviço centralizada – toda comunicação com o backend FastAPI passa por aqui.
 * Configure NEXT_PUBLIC_API_URL no ambiente de deploy ou no .env.local.
 */

import { supabase } from "./supabase";
import { translateAuthError } from "./auth-errors";
import { fetchWithSession } from "./authenticated-fetch";
import { readChatStream, type PublicChatCompletion } from "./chat-stream";
export type { PublicChatCompletion } from "./chat-stream";

const configuredApiUrl = process.env.NEXT_PUBLIC_API_URL?.trim();
const BASE_URL = configuredApiUrl
  ? configuredApiUrl.replace(/\/$/, "")
  : process.env.NODE_ENV === "production"
    ? null
    : "http://localhost:8000";
const API_UNAVAILABLE_MESSAGE = "O servidor do EchoMind ainda não está disponível.";

function apiUrl(path: string): string {
  if (!BASE_URL) throw new Error(API_UNAVAILABLE_MESSAGE);
  return `${BASE_URL}${path}`;
}

// ─── Tipos espelhados dos schemas Pydantic ────────────────────────────────────

export interface Faq {
  id: string;
  question: string;
  answer: string;
  show_in_chatbot: boolean;
  created_at: string;
}

export interface CompanyEvent {
  id: string;
  title: string;
  event_date: string;
  event_end_date: string;
  event_type: string;
  course: string;
  description: string | null;
  location: string;
  image_url: string | null;
  link_url: string | null;
  created_at: string;
}

export interface PublicEvent {
  id: string;
  title: string;
  event_date: string;
  event_end_date: string;
  event_type: string;
  course: string;
  description: string | null;
  location: string;
  image_url: string | null;
  link_url: string | null;
}

export interface EventInput {
  title: string;
  event_date: string;
  event_end_date: string;
  event_type: string;
  course: string;
  description?: string | null;
  location: string;
  image_url?: string | null;
  link_url?: string | null;
}

export interface EventCourse {
  id: string;
  name: string;
}

export interface PrivacySettings {
  privacy_controller?: string | null;
  privacy_email?: string | null;
  privacy_purpose?: string | null;
  privacy_legal_basis?: string | null;
  readonly chat_retention_days?: number | null;
  readonly privacy_ready?: boolean;
}

export interface Config extends PrivacySettings {
  id: string;
  public_slug: string;
  company_name: string;
  description: string | null;
  tone_of_voice: string;
  chat_voice_gender: string;
  website: string | null;
  phone: string | null;
  address: string | null;
  business_hours: string | null;
  updated_at: string | null;
}

export interface PublicInstitution extends PrivacySettings {
  public_slug: string;
  company_name: string;
  description: string | null;
  website: string | null;
  phone: string | null;
  address: string | null;
  business_hours: string | null;
}

export interface PublicFaq {
  id: string;
  question: string;
  answer: string;
}

export interface UnansweredQuestion {
  id: string;
  canonical_question: string;
  count: number;
  first_asked: string;
  last_asked: string;
  similar_questions: string[];
  triage_status: "pending" | "review" | "ignored";
  triage_reason: string | null;
}

export interface DashboardData {
  metrics_window_days?: number;
  total_questions: number;
  unanswered_questions: number;
  avg_response_time: string;
  /** null quando ainda não há avaliações de visitantes no período. */
  satisfaction_rate: number | null;
  feedback_count?: number;
  daily_interactions: { date: string; count: number }[];
  top_faqs: { question: string; count: number }[];
}

export interface RagOperationMetrics {
  total: number;
  success: number;
  error: number;
  average_latency_ms: number;
}

export interface RagMetricsData {
  period_days: number;
  start_date: string;
  end_date: string;
  has_data: boolean;
  query_count: number;
  query_error_count: number;
  failure_count: number;
  average_retrieved_results: number;
  unanswered_rate: number;
  retrieval: RagOperationMetrics;
  ingestion: RagOperationMetrics;
  source_types: {
    faq: number;
    event: number;
    document_chunk: number;
    document_parent: number;
    other: number;
  };
  daily: {
    date: string;
    queries: number;
    failures: number;
    unanswered: number;
  }[];
}

export interface TokenResponse {
  access_token: string;
  token_type: string;
  email: string;
}

export interface CurrentUser {
  id: string;
  email: string;
  is_active: boolean;
  created_at: string;
}

export type DocumentStatus = "pending" | "processing" | "ready" | "error";

export interface KnowledgeDocument {
  id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  status: DocumentStatus;
  chunk_count: number;
  document_type: string | null;
  document_number: string | null;
  department: string | null;
  published_at: string | null;
  valid_until: string | null;
  error_message: string | null;
  created_at: string;
  updated_at: string;
  processed_at: string | null;
}

export interface DocumentListResponse {
  documents: KnowledgeDocument[];
  total: number;
}

export interface DocumentUploadLimits {
  max_document_size_bytes: number;
}

export interface DocumentUploadMetadata {
  document_type?: string;
  document_number?: string;
  department?: string;
  published_at?: string;
  valid_until?: string;
}

// ─── Helper interno ───────────────────────────────────────────────────────────

const CLIENT_ERROR_MESSAGE = "Não foi possível concluir a solicitação.";
const SERVER_ERROR_MESSAGE = "O servidor não conseguiu concluir a solicitação.";

function apiErrorMessage(body: unknown, fallback: string): string {
  const detail = (body as { detail?: unknown } | null)?.detail;
  if (typeof detail === "string") return detail;
  const message = (detail as { message?: unknown } | null)?.message;
  return typeof message === "string" ? message : fallback;
}

async function handleAuthenticatedResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    throw new Error(res.status >= 500 ? SERVER_ERROR_MESSAGE : CLIENT_ERROR_MESSAGE);
  }

  // 204 No Content
  if (res.status === 204) return undefined as T;

  try {
    return (await res.json()) as T;
  } catch {
    throw new Error(SERVER_ERROR_MESSAGE);
  }
}

async function authenticatedFetch<T>(path: string, init: RequestInit): Promise<T> {
  const res = await fetchWithSession(apiUrl(path), init);
  return handleAuthenticatedResponse<T>(res);
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set("Content-Type", "application/json");
  return authenticatedFetch<T>(path, { ...init, headers });
}

async function multipartRequest<T>(path: string, formData: FormData): Promise<T> {
  return authenticatedFetch<T>(path, {
    method: "POST",
    body: formData,
  });
}

async function publicRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const url = apiUrl(path);
  const headers = new Headers(init?.headers);
  headers.set("Content-Type", "application/json");

  const res = await fetch(url, {
    ...init,
    headers: {
      ...Object.fromEntries(headers.entries()),
    },
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({ detail: res.statusText }));
    throw new Error(apiErrorMessage(body, `Erro ${res.status}`));
  }

  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

// ══════════════════════════════════════════════════════════════════════════════
//  AUTH
// ══════════════════════════════════════════════════════════════════════════════

export const authApi = {
  login: async (email: string, password: string): Promise<TokenResponse> => {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) {
      throw new Error(translateAuthError(error.message));
    }

    const accessToken = data.session?.access_token;
    if (!accessToken) {
      throw new Error("Sessão inválida. Tente novamente.");
    }

    return {
      access_token: accessToken,
      token_type: "bearer",
      email: data.user?.email ?? email,
    };
  },

  register: async (
    email: string,
    password: string,
    metadata?: { fullName?: string; companyName?: string }
  ) => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: {
          full_name: metadata?.fullName,
          company_name: metadata?.companyName,
        },
      },
    });
    if (error) {
      throw new Error(translateAuthError(error.message));
    }

    return { email: data.user?.email, requiresEmailConfirmation: !data.session };
  },

  resetPassword: async (email: string) => {
    const redirectTo =
      typeof window !== "undefined" ? `${window.location.origin}/redefinir-senha` : undefined;
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) {
      throw new Error(translateAuthError(error.message));
    }
  },

  /** Troca a senha da sessão atual (link de recuperação ou usuário logado). */
  updatePassword: async (password: string) => {
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      throw new Error(translateAuthError(error.message));
    }
  },

  logout: async () => {
    await supabase.auth.signOut();
  },

  me: () => request<CurrentUser>("/auth/me"),
};

// ══════════════════════════════════════════════════════════════════════════════
//  CHAT – streaming
// ══════════════════════════════════════════════════════════════════════════════

/**
 * Envia uma mensagem e recebe tokens em streaming.
 * @param message  Texto do usuário
 * @param onToken  Callback chamado a cada token recebido
 * @param onDone   Callback chamado quando o stream termina
 */
async function streamResponse(
  path: string,
  payload: Record<string, unknown>,
  onToken: (token: string) => void,
  onDone: (completion?: PublicChatCompletion) => void,
  onError: (err: Error) => void,
  authenticated = false,
  events = false,
): Promise<void> {
  let url: string;
  try {
    url = apiUrl(path);
  } catch {
    onError(new Error(API_UNAVAILABLE_MESSAGE));
    return;
  }
  // 1. Tenta conectar ao backend
  let res: Response;
  try {
    const send = authenticated ? fetchWithSession : fetch;
    res = await send(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(events ? { Accept: "text/event-stream" } : {}),
      },
      body: JSON.stringify(payload),
    });
  } catch (error) {
    onError(authenticated && error instanceof Error
      ? error
      : new Error("Não foi possível conectar ao servidor. Verifique se o backend está rodando."));
    return;
  }

  // 2. Erro HTTP antes do stream (503, 400, etc.)
  if (!res.ok) {
    let detail = `Erro ${res.status}`;
    try { detail = apiErrorMessage(await res.json(), detail); } catch {}
    onError(new Error(detail));
    return;
  }

  // 3. Lê o stream token a token
  try {
    const completion = await readChatStream(res, onToken, events);
    onDone(completion);
  } catch {
    onError(new Error("Conexão interrompida durante a resposta. Tente novamente."));
  }
}

/** Mensagem anterior da conversa, enviada para a IA entender perguntas de seguimento. */
export type ChatTurn = { role: "user" | "assistant"; content: string };

/** O backend aceita até 6 mensagens anteriores, cada uma com até 2000 caracteres. */
export const CHAT_HISTORY_MAX_MESSAGES = 6;

export function recentChatHistory(turns: ChatTurn[]): ChatTurn[] {
  return turns
    .map((turn) => ({ role: turn.role, content: turn.content.trim().slice(0, 2000) }))
    .filter((turn) => turn.content.length > 0)
    .slice(-CHAT_HISTORY_MAX_MESSAGES);
}

export function streamChat(
  message: string,
  tenantId: string,
  onToken: (token: string) => void,
  onDone: () => void,
  onError: (err: Error) => void,
  history: ChatTurn[] = [],
): Promise<void> {
  return streamResponse(
    "/chat",
    { message, tenant_id: tenantId, history: recentChatHistory(history) },
    onToken,
    onDone,
    onError,
    true
  );
}

export function streamPublicChat(
  message: string,
  publicSlug: string,
  onToken: (token: string) => void,
  onDone: (completion?: PublicChatCompletion) => void,
  onError: (err: Error) => void,
  history: ChatTurn[] = [],
): Promise<void> {
  return streamResponse(
    `/public/${encodeURIComponent(publicSlug)}/chat`,
    { message, history: recentChatHistory(history) },
    onToken,
    onDone,
    onError,
    false,
    true,
  );
}

export function submitPublicFeedback(publicSlug: string, token: string, helpful: boolean): Promise<void> {
  return publicRequest<void>(`/public/${encodeURIComponent(publicSlug)}/feedback`, {
    method: "POST", body: JSON.stringify({ token, helpful }),
  });
}

export function submitPublicUnanswered(publicSlug: string, token: string): Promise<void> {
  return publicRequest<void>(`/public/${encodeURIComponent(publicSlug)}/unanswered`, {
    method: "POST", body: JSON.stringify({ token }),
  });
}

// ══════════════════════════════════════════════════════════════════════════════
//  FAQs
// ══════════════════════════════════════════════════════════════════════════════

export const faqApi = {
  list: () => request<Faq[]>("/faqs"),

  listChatbot: (tenantId: string) =>
    request<Faq[]>(`/faqs/chatbot?tenant_id=${encodeURIComponent(tenantId)}`),

  create: (data: { question: string; answer: string; show_in_chatbot?: boolean }) =>
    request<Faq>("/faqs", { method: "POST", body: JSON.stringify(data) }),

  update: (id: string, data: Partial<{ question: string; answer: string; show_in_chatbot: boolean }>) =>
    request<Faq>(`/faqs/${id}`, { method: "PUT", body: JSON.stringify(data) }),

  toggleChatbot: (id: string) =>
    request<Faq>(`/faqs/${id}/toggle-chatbot`, { method: "PATCH" }),

  delete: (id: string) =>
    request<void>(`/faqs/${id}`, { method: "DELETE" }),
};

// ══════════════════════════════════════════════════════════════════════════════
//  EVENTS
// ══════════════════════════════════════════════════════════════════════════════

export const eventApi = {
  list: () => request<CompanyEvent[]>("/events"),

  listCourses: () => request<EventCourse[]>("/events/courses"),

  createCourse: (name: string) =>
    request<EventCourse>("/events/courses", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),

  create: (data: EventInput) =>
    request<CompanyEvent>("/events", { method: "POST", body: JSON.stringify(data) }),

  update: (id: string, data: Partial<EventInput>) =>
    request<CompanyEvent>(`/events/${id}`, { method: "PUT", body: JSON.stringify(data) }),

  delete: (id: string) =>
    request<void>(`/events/${id}`, { method: "DELETE" }),
};

// ══════════════════════════════════════════════════════════════════════════════
//  DOCUMENTOS
// ══════════════════════════════════════════════════════════════════════════════

const DOCUMENT_METADATA_FIELDS = [
  "document_type",
  "document_number",
  "department",
  "published_at",
  "valid_until",
] as const satisfies readonly (keyof DocumentUploadMetadata)[];

export const documentApi = {
  uploadLimits: (signal?: AbortSignal) =>
    request<DocumentUploadLimits>("/documents/upload-limits", { method: "GET", signal }),

  list: (signal?: AbortSignal) =>
    request<DocumentListResponse>("/documents", { method: "GET", signal }),

  get: (id: string) =>
    request<KnowledgeDocument>(`/documents/${encodeURIComponent(id)}`, { method: "GET" }),

  upload: (file: File, metadata: DocumentUploadMetadata = {}) => {
    const formData = new FormData();
    formData.append("file", file);
    for (const field of DOCUMENT_METADATA_FIELDS) {
      const value = metadata[field];
      if (value !== undefined) {
        formData.append(field, value);
      }
    }

    return multipartRequest<KnowledgeDocument>("/documents/upload", formData);
  },

  delete: (id: string) =>
    request<void>(`/documents/${encodeURIComponent(id)}`, { method: "DELETE" }),

  /** Baixa o arquivo original, byte a byte, como foi enviado. */
  downloadOriginal: async (id: string): Promise<Blob> => {
    const res = await fetchWithSession(
      apiUrl(`/documents/${encodeURIComponent(id)}/download`),
      { method: "GET", cache: "no-store" },
    );
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(apiErrorMessage(
        body,
        res.status >= 500 ? SERVER_ERROR_MESSAGE : CLIENT_ERROR_MESSAGE,
      ));
    }
    return res.blob();
  },
};

// ══════════════════════════════════════════════════════════════════════════════
//  CONFIGURAÇÃO
// ══════════════════════════════════════════════════════════════════════════════

export const configApi = {
  get: () => request<Config>("/config"),

  getPublic: (tenantId: string) =>
    request<Config>(`/config/public?tenant_id=${encodeURIComponent(tenantId)}`),

  save: (data: Omit<Partial<Config>, "chat_retention_days" | "privacy_ready">) =>
    request<Config>("/config", { method: "PUT", body: JSON.stringify(data) }),
};

export const publicPortalApi = {
  getInstitution: (publicSlug: string) =>
    publicRequest<PublicInstitution>(
      `/public/${encodeURIComponent(publicSlug)}`
    ),

  listFaqs: (publicSlug: string) =>
    publicRequest<PublicFaq[]>(
      `/public/${encodeURIComponent(publicSlug)}/faqs`
    ),

  listEvents: (publicSlug: string) =>
    publicRequest<PublicEvent[]>(
      `/public/${encodeURIComponent(publicSlug)}/events`
    ),

};

// ══════════════════════════════════════════════════════════════════════════════
//  PERGUNTAS NÃO RESPONDIDAS
// ══════════════════════════════════════════════════════════════════════════════

export const unansweredApi = {
  list: (status: "pending" | "review" | "ignored" = "pending") =>
    request<UnansweredQuestion[]>(`/unanswered?status=${status}`),

  convert: (id: string, answer: string, question?: string) =>
    request<Faq>(`/unanswered/${id}/convert`, {
      method: "POST",
      body: JSON.stringify({ answer, question }),
    }),

  /** Remove a pergunta da lista sem criar FAQ. */
  delete: (id: string) =>
    request<void>(`/unanswered/${id}`, { method: "DELETE" }),

  ignore: (id: string) =>
    request<void>(`/unanswered/${id}/ignore`, { method: "POST" }),

  approve: (id: string) =>
    request<void>(`/unanswered/${id}/approve`, { method: "POST" }),

  restore: (id: string) =>
    request<void>(`/unanswered/${id}/restore`, { method: "POST" }),

};

// ══════════════════════════════════════════════════════════════════════════════
//  DASHBOARD
// ══════════════════════════════════════════════════════════════════════════════

export const dashboardApi = {
  get: () => request<DashboardData>("/dashboard"),
  getRagMetrics: (days = 30) =>
    request<RagMetricsData>(`/dashboard/rag-metrics?days=${days}`),
};


// ══════════════════════════════════════════════════════════════════════════════
//  FEEDBACK DO CHATBOT
// ══════════════════════════════════════════════════════════════════════════════

export const feedbackApi = {
  save: (data: { question: string; answer: string; helpful: boolean; tenant_id: string }) =>
    request<{ saved: boolean; helpful: boolean }>("/feedback", {
      method: "POST",
      body: JSON.stringify(data),
    }),
};

