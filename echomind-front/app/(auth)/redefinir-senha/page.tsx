"use client";

import { useEffect, useState } from "react";
import { AuthActions, AuthField, AuthFields, AuthForm, AuthLink, AuthPanel, AuthSubmit, AuthSuccess } from "../_components/auth-form";
import { toast } from "sonner";
import { authApi } from "@/lib/api";
import { supabase } from "@/lib/supabase";

type LinkState = "checking" | "ready" | "invalid";

/**
 * Página aberta pelo link de recuperação de senha. A Supabase cria a sessão a partir do link; sem ela, o link expirou.
 */
export default function ResetPasswordPage() {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [updated, setUpdated] = useState(false);
  const [linkState, setLinkState] = useState<LinkState>("checking");

  useEffect(() => {
    let active = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (active && session && (event === "PASSWORD_RECOVERY" || event === "SIGNED_IN" || event === "INITIAL_SESSION")) {
        setLinkState("ready");
      }
    });
    // getSession espera a Supabase ler o link; sem sessão, ele expirou ou já foi usado.
    supabase.auth.getSession().then(({ data }) => {
      if (active) setLinkState((state) => (data.session ? "ready" : state === "ready" ? state : "invalid"));
    }).catch(() => { if (active) setLinkState("invalid"); });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();

    if (password.length < 6) {
      toast.error("A senha deve ter pelo menos 6 caracteres");
      return;
    }

    if (password !== confirmPassword) {
      toast.error("As senhas não conferem");
      return;
    }

    setLoading(true);

    try {
      await authApi.updatePassword(password);
      // Encerra a sessão aberta pelo link: a próxima entrada usa a senha nova.
      await authApi.logout().catch(() => {});
      setUpdated(true);
      toast.success("Senha atualizada com sucesso!");
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Não foi possível atualizar a senha. Solicite um novo link."
      );
    } finally {
      setLoading(false);
    }
  };

  if (updated) {
    return (
      <AuthPanel title="Redefinir senha" description="Escolha uma nova senha para sua conta">
        <AuthSuccess>Sua senha foi atualizada. Entre com a nova senha.</AuthSuccess>
      </AuthPanel>
    );
  }

  if (linkState === "invalid") {
    return (
      <AuthPanel title="Redefinir senha" description="Escolha uma nova senha para sua conta">
        <div className="space-y-6 text-center">
          <p role="alert" className="text-base leading-6 text-muted-foreground">
            Este link é inválido ou expirou. Peça um novo link para redefinir a senha.
          </p>
          <AuthActions>
            <AuthLink href="/recuperar-senha">Pedir novo link</AuthLink>
            <AuthLink href="/login">Voltar para o login</AuthLink>
          </AuthActions>
        </div>
      </AuthPanel>
    );
  }

  return (
    <AuthPanel title="Redefinir senha" description="Escolha uma nova senha para sua conta">
      <AuthForm onSubmit={handleUpdatePassword} aria-busy={linkState === "checking"}>
        <AuthFields>
          <AuthField id="password" label="Nova senha" type="password" placeholder="Mínimo 6 caracteres" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="new-password" />
          <AuthField id="confirm-password" label="Confirmar senha" type="password" placeholder="Digite novamente" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required autoComplete="new-password" />
        </AuthFields>
        <AuthActions>
          <AuthSubmit loading={loading || linkState === "checking"}>Atualizar senha</AuthSubmit>
          <AuthLink href="/login">Voltar para o login</AuthLink>
        </AuthActions>
      </AuthForm>
    </AuthPanel>
  );
}
