import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ signUp: vi.fn(), signInWithPassword: vi.fn(), resetPasswordForEmail: vi.fn(), updateUser: vi.fn() }));
vi.mock("./supabase", () => ({ supabase: { auth: mocks } }));

import { authApi } from "./api";
import { translateAuthError } from "./auth-errors";

beforeEach(() => vi.resetAllMocks());

describe("autenticação com a Supabase", () => {
  it.each([
    { session: null, requiresEmailConfirmation: true },
    { session: {}, requiresEmailConfirmation: false },
  ])("informa confirmação pendente=$requiresEmailConfirmation a partir da sessão retornada", async ({ session, requiresEmailConfirmation }) => {
    mocks.signUp.mockResolvedValue({
      data: { user: { email: "auth@example.test" }, session }, error: null,
    });
    await expect(authApi.register("auth@example.test", "synthetic-password", {
      fullName: "Pessoa de teste", companyName: "Instituição de teste",
    })).resolves.toEqual({ email: "auth@example.test", requiresEmailConfirmation });
    expect(mocks.signUp).toHaveBeenCalledWith({
      email: "auth@example.test", password: "synthetic-password",
      options: { data: { full_name: "Pessoa de teste", company_name: "Instituição de teste" } },
    });
  });

  it("preserva erros do provedor sem anunciar uma conta criada", async () => {
    mocks.signUp.mockResolvedValue({ data: { user: null, session: null }, error: { message: "Cadastro indisponível" } });
    await expect(authApi.register("auth@example.test", "synthetic-password")).rejects.toThrow("Cadastro indisponível");
  });

  it("traduz credenciais inválidas no login", async () => {
    mocks.signInWithPassword.mockResolvedValue({ data: { session: null }, error: { message: "Invalid login credentials" } });
    await expect(authApi.login("a@example.test", "x")).rejects.toThrow("Email ou senha incorretos.");
  });

  it("traduz o limite de envio do email de recuperação", async () => {
    mocks.resetPasswordForEmail.mockResolvedValue({ error: { message: "For security purposes, you can only request this after 42 seconds." } });
    await expect(authApi.resetPassword("a@example.test")).rejects.toThrow("Muitas tentativas.");
  });

  it("atualiza a senha da sessão atual e traduz link expirado", async () => {
    mocks.updateUser.mockResolvedValueOnce({ error: null });
    await expect(authApi.updatePassword("nova-senha")).resolves.toBeUndefined();
    expect(mocks.updateUser).toHaveBeenCalledWith({ password: "nova-senha" });
    mocks.updateUser.mockResolvedValueOnce({ error: { message: "Auth session missing!" } });
    await expect(authApi.updatePassword("nova-senha")).rejects.toThrow("Este link é inválido ou expirou.");
  });

  it("mantém mensagens desconhecidas", () => {
    expect(translateAuthError("Algo diferente")).toBe("Algo diferente");
    expect(translateAuthError(undefined, "padrão")).toBe("padrão");
  });
});
