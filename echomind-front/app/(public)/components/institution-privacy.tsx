"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { FramedPage, framedPage as styles } from "@/components/framed-page";
import { publicPortalApi, type PublicInstitution } from "@/lib/api";

export function InstitutionPrivacy({ publicSlug }: { publicSlug: string }) {
  const [institution, setInstitution] = useState<PublicInstitution | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    publicPortalApi.getInstitution(publicSlug).then(value => { if (active) setInstitution(value); })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [publicSlug]);
  return (
    <FramedPage actions={<Link href={`/p/${encodeURIComponent(publicSlug)}`}><ArrowLeft aria-hidden="true" />Voltar ao portal da instituição</Link>}>
    <article className={styles.prose}>
      <h1>Privacidade no atendimento</h1>
      {!institution ? <p role={failed ? "alert" : "status"}>{failed ? "Não foi possível carregar as informações da instituição. Tente novamente mais tarde." : "Carregando informações de privacidade…"}</p> : <>
        <p className={styles.lead}>{institution.company_name}</p>
        {!institution.privacy_ready ? <p role="status" className={styles.note}>As informações de privacidade ainda estão incompletas.</p> : null}
        <section><h2>Responsável e contato</h2>
          <p>Controlador: {institution.privacy_controller || "ainda não informado pela instituição"}.</p>
          {institution.privacy_email ? <p>Para solicitar acesso, correção ou eliminação quando cabível, escreva para{" "}
            <a href={`mailto:${encodeURIComponent(institution.privacy_email)}?subject=${encodeURIComponent("Pedido de privacidade — EchoMind")}`}>{institution.privacy_email}</a>.
          </p> : <p>O canal de privacidade da instituição ainda não foi cadastrado. Solicite esse contato pelos canais oficiais da instituição.</p>}
          <p>Informe a instituição, o direito que deseja exercer e uma referência mínima do atendimento, como data aproximada e assunto. Não envie senhas ou documentos pessoais por iniciativa própria. A instituição poderá verificar sua identidade de forma proporcional ao pedido.</p>
          <p>Você também pode pedir confirmação do tratamento e informações sobre compartilhamento, anonimização ou bloqueio de dados desnecessários ou tratados irregularmente, além de portabilidade, oposição e revogação de consentimento quando cabíveis. O atendimento é gratuito, observadas as condições legais. Consulte os <a href="https://www.gov.br/anpd/pt-br/assuntos/titular-de-dados-1/direito-dos-titulares" target="_blank" rel="noopener noreferrer">direitos explicados pela ANPD</a>.</p>
        </section>
        <section><h2>Finalidade e base legal do chat</h2>
          <p className="whitespace-pre-wrap">{institution.privacy_purpose || "Finalidade ainda não informada."}</p>
          <p className="whitespace-pre-wrap">Base legal informada pela instituição: {institution.privacy_legal_basis || "ainda não definida"}.</p>
        </section>
        <section><h2>Dados e fornecedores</h2>
          <p>O chat não exige uma conta de visitante. Perguntas, respostas, avaliações quando utilizadas e datas são armazenadas para o atendimento. Quando o bot não consegue responder, a pergunta só é encaminhada à fila de não respondidas após sua confirmação e passa pela triagem administrativa. Escolher “Agora não” não exclui a conversa do histórico. Encaminhar a pergunta não garante uma resposta posterior.</p>
          <p>Antes de consultar a base, enviar à IA ou gravar a pergunta, o chat público substitui padrões comuns de CPF, CNPJ numérico, e-mail e telefone com DDD por [DADO]. Esse filtro não reconhece todos os dados pessoais. A mensagem original chega à API para filtragem e permanece visível no seu navegador durante a conversa.</p>
          <p>A pergunta e trechos relevantes da base podem ser enviados à Groq para gerar respostas. O Supabase armazena dados e autentica administradores. Fornecedores e hospedagem podem tratar dados fora do Brasil, conforme a contratação. Consulte o responsável sobre operadores, países e condições aplicáveis.</p>
          <p>Não envie CPF, senhas, dados de saúde ou informações de terceiros. As respostas da IA podem conter erros; confirme informações importantes com a instituição.</p>
        </section>
        <section><h2>Retenção</h2>
          {institution.chat_retention_days ? <p>Prazo de retenção do histórico: {institution.chat_retention_days} dias, definido pela operação do EchoMind. A limpeza automática roda a cada hora enquanto a API está ativa. Registros podem permanecer até a próxima execução após o prazo.</p> : <p>O prazo de retenção do histórico está indisponível.</p>}
          <p>A limpeza abrange conversas e a fila de perguntas não respondidas. Documentos, FAQs publicadas, contas, cópias de segurança e dados dos fornecedores seguem procedimentos próprios, que a instituição deve informar. As exceções legais de conservação são avaliadas no atendimento ao pedido.</p>
        </section>
        <section><h2>Mapas e armazenamento no navegador</h2>
          <p>O mapa é um guia visual com blocos, espaços internos, pontos de referência e fotos publicados pela instituição. Tocar em um local ou escanear seu QR Code abre a mesma ficha. O guia funciona sem solicitar a localização do visitante. As imagens de fundo do mapa são carregadas de terceiros, que recebem seu IP e podem inferir a área visualizada.</p>
          <p>O navegador guarda a preferência de tema e, para administradores, dados necessários à sessão de login. Não há conta de visitante para conversar.</p>
        </section>
        <p className={styles.note}>Para esclarecer as condições de tratamento dos seus dados, entre em contato com a instituição pelo canal informado acima.</p>
      </>}
      <p className={styles.lead}><Link href="/privacidade#contato-equipe">Contato da equipe técnica Horizon Code</Link>. Esse é o contato do projeto; o canal da instituição, quando cadastrado, aparece acima.</p>
    </article>
    </FramedPage>
  );
}
