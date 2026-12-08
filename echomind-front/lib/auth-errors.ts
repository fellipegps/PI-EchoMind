/** Traduz as mensagens em inglês da Supabase Auth para o painel. */
const KNOWN_ERRORS: Array<[RegExp, string]> = [
  [/invalid login credentials/i, "Email ou senha incorretos."],
  [/email not confirmed/i, "Confirme seu email pelo link recebido antes de entrar."],
  [/rate limit|only request this after|too many requests/i, "Muitas tentativas. Aguarde alguns minutos e tente novamente."],
  [/should be different from the old password/i, "A nova senha deve ser diferente da atual."],
  [/password should be at least/i, "A senha deve ter pelo menos 6 caracteres"],
  [/weak password|password is known to be weak/i, "Escolha uma senha mais forte."],
  [/auth session missing|session.*expired|invalid.*(token|link)|token has expired|otp_expired/i, "Este link é inválido ou expirou. Solicite um novo link."],
  [/user not found/i, "Email ou senha incorretos."],
];

export function translateAuthError(message: string | undefined, fallback = "Não foi possível concluir a solicitação. Tente novamente."): string {
  if (!message) return fallback;
  for (const [pattern, translated] of KNOWN_ERRORS) {
    if (pattern.test(message)) return translated;
  }
  return message;
}
