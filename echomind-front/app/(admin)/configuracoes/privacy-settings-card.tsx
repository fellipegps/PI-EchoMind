"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Headset, MapPinned, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { PrivacySettings } from "@/lib/api";

/** Hipóteses do art. 7º da LGPD que costumam se aplicar a um chat de atendimento. */
export const LEGAL_BASIS_OPTIONS = [
  "Execução de contrato ou de procedimentos preliminares a pedido do titular (art. 7º, V, da LGPD)",
  "Legítimo interesse da instituição (art. 7º, IX, da LGPD)",
  "Cumprimento de obrigação legal ou regulatória (art. 7º, II, da LGPD)",
  "Execução de políticas públicas pela administração pública (art. 7º, III, da LGPD)",
  "Consentimento do titular (art. 7º, I, da LGPD)",
] as const;

const OTHER_BASIS = "outra";

export function suggestedPurpose(companyName?: string | null): string {
  const institution = companyName?.trim() || "a instituição";
  return `Responder às dúvidas de visitantes, estudantes e candidatos sobre ${institution}, `
    + "seus cursos, serviços, eventos e locais, e melhorar as informações publicadas "
    + "a partir das perguntas que o chat não conseguiu responder.";
}

export function PrivacySettingsCard({ value, companyName, onChange, onSave, saving }: {
  value: PrivacySettings;
  companyName?: string | null;
  onChange: (update: PrivacySettings) => void;
  onSave: () => void;
  saving: boolean;
}) {
  const basis = value.privacy_legal_basis ?? "";
  const isPreset = (LEGAL_BASIS_OPTIONS as readonly string[]).includes(basis);
  const [customBasis, setCustomBasis] = useState(Boolean(basis) && !isPreset);
  const selectedBasis = customBasis ? OTHER_BASIS : isPreset ? basis : "";

  const submit = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); onSave(); };
  const chooseBasis = (choice: string) => {
    if (choice === OTHER_BASIS) {
      setCustomBasis(true);
      if (isPreset) onChange({ privacy_legal_basis: "" });
      return;
    }
    setCustomBasis(false);
    onChange({ privacy_legal_basis: choice || null });
  };

  return (
    <form onSubmit={submit} aria-label="Configurações de privacidade" aria-busy={saving}>
      <Card>
        <CardHeader>
          <CardTitle><h2 className="text-lg">Privacidade e retenção</h2></CardTitle>
          <CardDescription>Pela LGPD, a instituição é a controladora dos dados do atendimento. Estas informações são publicadas no aviso de privacidade do portal. Preencha os dados aprovados pelo responsável por privacidade.</CardDescription>
          <p role="status" className="text-sm text-muted-foreground">{value.privacy_ready
            ? "Informações de privacidade cadastradas."
            : "Informações de privacidade incompletas. Você pode continuar testando o chat."}</p>
        </CardHeader>
        <CardContent className="space-y-4">
          <nav aria-label="Políticas e contato"
            className="flex flex-wrap gap-x-6 gap-y-1 border-b pb-3 text-sm font-medium text-primary">
            <Link href="/privacidade" className="inline-flex min-h-11 items-center gap-2 hover:underline">
              <ShieldCheck aria-hidden="true" className="size-4" />Aviso de privacidade
            </Link>
            <Link href="/privacidade#contato-equipe" className="inline-flex min-h-11 items-center gap-2 hover:underline">
              <Headset aria-hidden="true" className="size-4" />Falar com a equipe EchoMind
            </Link>
            <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-2 hover:underline">
              <MapPinned aria-hidden="true" className="size-4" />Licença do OpenStreetMap
            </a>
          </nav>
          <div className="space-y-2"><Label htmlFor="privacy-controller">Instituição responsável pelos dados</Label>
            <Input id="privacy-controller" minLength={2} maxLength={200} value={value.privacy_controller ?? ""} onChange={e => onChange({ privacy_controller: e.target.value })} aria-describedby="privacy-controller-help" />
            <p id="privacy-controller-help" className="text-sm text-muted-foreground">Em geral é a própria instituição, por isso o campo vem preenchido com o nome cadastrado. Altere apenas se outra entidade decide como os dados são usados, como a mantenedora.</p>
          </div>
          <div className="space-y-2"><Label htmlFor="privacy-email">E-mail para pedidos de privacidade</Label>
            <Input id="privacy-email" type="email" maxLength={320} value={value.privacy_email ?? ""} onChange={e => onChange({ privacy_email: e.target.value })} aria-describedby="privacy-email-help" />
            <p id="privacy-email-help" className="text-sm text-muted-foreground">Use um endereço monitorado pela equipe, como o do encarregado (DPO), para receber pedidos de acesso, correção e eliminação de dados.</p>
          </div>
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor="privacy-purpose">Finalidade do uso dos dados no chat</Label>
              <Button type="button" variant="outline" size="sm" onClick={() => onChange({ privacy_purpose: suggestedPurpose(companyName) })}>Usar texto sugerido</Button>
            </div>
            <Textarea id="privacy-purpose" minLength={10} maxLength={1000} value={value.privacy_purpose ?? ""} onChange={e => onChange({ privacy_purpose: e.target.value })} aria-describedby="privacy-purpose-help" />
            <p id="privacy-purpose-help" className="text-sm text-muted-foreground">O texto sugerido descreve o uso padrão do EchoMind. Revise e ajuste antes de salvar.</p>
          </div>
          <div className="space-y-2"><Label htmlFor="privacy-legal-basis">Base legal definida pela instituição</Label>
            <select id="privacy-legal-basis" value={selectedBasis} onChange={e => chooseBasis(e.target.value)} aria-describedby="privacy-basis-help"
              className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50">
              <option value="">Selecione a base legal</option>
              {LEGAL_BASIS_OPTIONS.map(option => <option key={option} value={option}>{option}</option>)}
              <option value={OTHER_BASIS}>Outra hipótese (descrever)</option>
            </select>
            {customBasis ? <>
              <Label htmlFor="privacy-legal-basis-other" className="sr-only">Descreva a base legal</Label>
              <Textarea id="privacy-legal-basis-other" minLength={5} maxLength={1000} placeholder="Descreva a hipótese legal e o artigo correspondente" value={basis} onChange={e => onChange({ privacy_legal_basis: e.target.value })} />
            </> : null}
            <p id="privacy-basis-help" className="text-sm text-muted-foreground">Confirme a escolha com o responsável por privacidade. Legítimo interesse exige uma avaliação documentada; consentimento exige coleta específica, que o chat não faz.</p>
          </div>
          <section className="space-y-2 border-t pt-4" aria-labelledby="privacy-retention">
            <h3 id="privacy-retention" className="text-sm font-medium">Prazo de retenção do histórico</h3>
            <p>{value.chat_retention_days ? `${value.chat_retention_days} dias` : "Prazo indisponível."}</p>
            <p className="text-sm text-muted-foreground">
              Definido pela operação do EchoMind para todas as instituições. A limpeza automática roda a cada hora e remove conversas e itens da triagem que ultrapassam o prazo.
            </p>
          </section>
        </CardContent>
        <CardFooter><Button type="submit" disabled={saving}>{saving ? "Salvando privacidade…" : "Salvar privacidade"}</Button></CardFooter>
      </Card>
    </form>
  );
}
