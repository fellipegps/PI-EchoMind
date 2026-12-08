import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChangePasswordCard } from "./change-password-card";

const mocks = vi.hoisted(() => ({ updatePassword: vi.fn(), success: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/api", () => ({ authApi: { updatePassword: mocks.updatePassword } }));
vi.mock("sonner", () => ({ toast: { success: mocks.success, error: mocks.error } }));

beforeEach(() => vi.resetAllMocks());

async function fill(password: string, confirmation: string) {
  const user = userEvent.setup();
  render(<ChangePasswordCard />);
  await user.type(screen.getByLabelText("Nova senha"), password);
  await user.type(screen.getByLabelText("Confirmar nova senha"), confirmation);
  await user.click(screen.getByRole("button", { name: "Alterar senha" }));
}

describe("Alterar senha no painel", () => {
  it("confere a confirmação antes de enviar", async () => {
    await fill("nova-senha", "outra-senha");
    expect(mocks.error).toHaveBeenCalledWith("As senhas não conferem");
    expect(mocks.updatePassword).not.toHaveBeenCalled();
  });

  it("troca a senha e limpa os campos", async () => {
    mocks.updatePassword.mockResolvedValue(undefined);
    await fill("nova-senha", "nova-senha");
    await waitFor(() => expect(mocks.success).toHaveBeenCalledWith("Senha alterada com sucesso!"));
    expect(mocks.updatePassword).toHaveBeenCalledWith("nova-senha");
    expect(screen.getByLabelText("Nova senha")).toHaveValue("");
  });

  it("mostra o erro do provedor", async () => {
    mocks.updatePassword.mockRejectedValue(new Error("A nova senha deve ser diferente da atual."));
    await fill("nova-senha", "nova-senha");
    await waitFor(() => expect(mocks.error).toHaveBeenCalledWith("A nova senha deve ser diferente da atual."));
  });
});
