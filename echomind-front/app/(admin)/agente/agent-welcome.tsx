import { useEffect, useState } from "react";
import { faqApi, type Faq } from "@/lib/api";
import { PublicChatWelcome } from "../../(public)/components/public-chat-welcome";

type Suggestion = Pick<Faq, "id" | "question">;

export function AgentWelcome({ tenantId, onSelect }: {
  tenantId: string;
  onSelect: (question: string) => void;
}) {
  const [faqs, setFaqs] = useState<Suggestion[]>([]);

  useEffect(() => {
    if (!tenantId) return;
    let active = true;
    faqApi.listChatbot(tenantId)
      .then((items) => {
        if (!active) return;
        setFaqs(items
          .filter((faq) => faq.show_in_chatbot !== false && faq.question.trim())
          .slice(0, 4)
          .map(({ id, question }) => ({ id, question })));
      })
      .catch(() => {
        // O teste de mensagens continua disponível sem sugestões.
        if (active) setFaqs([]);
      });
    return () => { active = false; };
  }, [tenantId]);

  return <PublicChatWelcome faqs={faqs} disabled={!tenantId} onQuestion={onSelect} />;
}
