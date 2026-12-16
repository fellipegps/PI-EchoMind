import { useEffect, useState } from "react";
import { EchoMindMark } from "@/components/echomind-mark";
import type { PublicFaq } from "@/lib/api";
import styles from "./public-chat.module.css";

export function PublicChatWelcome({ faqs, disabled, onQuestion }: {
  faqs: Pick<PublicFaq, "id" | "question">[];
  disabled: boolean;
  onQuestion: (question: string) => void;
}) {
  const [step, setStep] = useState(0);
  const [focused, setFocused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const rotate = faqs.length === 4 && !disabled && !focused && !hovered;

  useEffect(() => {
    if (!rotate) return;
    const timer = window.setInterval(() => setStep((value) => value + 1), 10_000);
    return () => window.clearInterval(timer);
  }, [rotate]);

  // A quarta posição fica invisível ao terminar a animação de saída.
  const rows = faqs.length === 4
    ? [1, 0, -1, -2].map((offset) => faqs[(step + offset + 4) % 4])
    : faqs;

  return (
    <div className={styles.welcome}>
      <div className={styles.welcomeMark} role="img" aria-label="EchoMind">
        <EchoMindMark />
      </div>
      {rows.length > 0 && (
        <div className={styles.questions} key={step} role="group" aria-label="Perguntas frequentes"
          data-rotating={step > 0}
          onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)}>
          {rows.map(({ id, question }, index) => (
            <button type="button" key={id} title={question}
              disabled={disabled || index === 3} aria-hidden={index === 3}
              onClick={() => onQuestion(question)}>
              <span>{question}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
