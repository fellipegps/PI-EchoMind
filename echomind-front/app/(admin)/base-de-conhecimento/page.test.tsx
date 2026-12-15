import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mounts = vi.hoisted(() => ({ faq: vi.fn(), documents: vi.fn() }));

vi.mock("./components/faq-tab", () => ({
  FaqTab: function MockFaqTab() {
    const [query, setQuery] = useState("");
    useEffect(() => { mounts.faq(); }, []);
    return <div>
      <p>Conteúdo de FAQs</p>
      <input aria-label="Buscar FAQs" value={query} onChange={(event) => setQuery(event.target.value)} />
    </div>;
  },
}));
vi.mock("./components/document-tab", () => ({
  DocumentTab: function MockDocumentTab({ active = true }: { active?: boolean }) {
    useEffect(() => { mounts.documents(); }, []);
    return <div data-active={active}>Conteúdo de documentos</div>;
  },
}));

import KnowledgeBasePage from "./page";

describe("KnowledgeBasePage", () => {
  beforeEach(() => {
    mounts.faq.mockClear();
    mounts.documents.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it.each(["mouse", "focus", "Enter", " "])(
    "cancela a troca pendente ao retornar rapidamente a FAQs por %s",
    (interaction) => {
      vi.useFakeTimers();
      render(<KnowledgeBasePage />);

      const faqs = screen.getByRole("tab", { name: "FAQs" });
      const documents = screen.getByRole("tab", { name: "Documentos" });
      const activate = (tab: HTMLElement) => {
        if (interaction === "mouse") {
          fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
        } else if (interaction === "focus") {
          act(() => tab.focus());
        } else {
          fireEvent.keyDown(tab, { key: interaction });
        }
      };

      activate(documents);
      expect(mounts.documents).toHaveBeenCalledOnce();
      act(() => vi.advanceTimersByTime(40));
      activate(faqs);

      expect(faqs).toHaveAttribute("aria-selected", "true");
      expect(documents).toHaveAttribute("aria-selected", "false");
      expect(screen.getByText("Conteúdo de FAQs")).toBeVisible();
      expect(screen.getByText("Conteúdo de documentos")).not.toBeVisible();

      act(() => vi.advanceTimersByTime(200));
      expect(faqs).toHaveAttribute("aria-selected", "true");
      expect(screen.getByText("Conteúdo de FAQs")).toBeVisible();
      expect(screen.getByText("Conteúdo de documentos")).not.toBeVisible();
    },
  );

  it("mantém FAQs inicial e permite percorrer somente FAQs e Documentos por teclado", async () => {
    const user = userEvent.setup();
    render(<KnowledgeBasePage />);

    expect(screen.getByRole("tab", { name: "FAQs" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Documentos" })).toBeInTheDocument();
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(screen.getByRole("tab", { name: "FAQs" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Conteúdo de FAQs")).toBeInTheDocument();
    screen.getByRole("tab", { name: "FAQs" }).focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(screen.getByRole("tab", { name: "Documentos" })).toHaveAttribute("aria-selected", "true"));
    expect(screen.getByText("Conteúdo de documentos")).toBeVisible();
    await user.keyboard("{ArrowLeft}");
    await waitFor(() => expect(screen.getByRole("tab", { name: "FAQs" })).toHaveAttribute("aria-selected", "true"));
    expect(screen.getByText("Conteúdo de FAQs")).toBeVisible();
    expect(screen.getByText("Gerencie os documentos, organize as respostas e escolha quais FAQs exibir no chatbot.")).toBeInTheDocument();
  });

  it("preserva a busca e as montagens ao alternar, carregando Documentos apenas após a primeira visita", async () => {
    const user = userEvent.setup();
    render(<KnowledgeBasePage />);

    const faqs = screen.getByRole("tab", { name: "FAQs" });
    const documents = screen.getByRole("tab", { name: "Documentos" });
    const search = screen.getByRole("textbox", { name: "Buscar FAQs" });
    expect(mounts.faq).toHaveBeenCalledOnce();
    expect(mounts.documents).not.toHaveBeenCalled();
    expect(screen.queryByText("Conteúdo de documentos")).not.toBeInTheDocument();
    await user.type(search, "matrícula");

    await user.click(documents);
    await waitFor(() => expect(documents).toHaveAttribute("aria-selected", "true"));
    const documentContent = screen.getByText("Conteúdo de documentos");
    expect(documentContent).toBeVisible();
    expect(documentContent).toHaveAttribute("data-active", "true");
    expect(search).toHaveValue("matrícula");
    expect(search).not.toBeVisible();
    expect(screen.queryByRole("textbox", { name: "Buscar FAQs" })).not.toBeInTheDocument();

    await user.click(faqs);
    await waitFor(() => expect(faqs).toHaveAttribute("aria-selected", "true"));
    expect(screen.getByRole("textbox", { name: "Buscar FAQs" })).toBe(search);
    expect(search).toHaveValue("matrícula");
    expect(search).toBeVisible();
    expect(documentContent).not.toBeVisible();
    expect(documentContent).toHaveAttribute("data-active", "false");

    await user.click(documents);
    await waitFor(() => expect(documents).toHaveAttribute("aria-selected", "true"));
    expect(screen.getByText("Conteúdo de documentos")).toBe(documentContent);
    expect(documentContent).toBeVisible();
    expect(documentContent).toHaveAttribute("data-active", "true");
    expect(mounts.faq).toHaveBeenCalledOnce();
    expect(mounts.documents).toHaveBeenCalledOnce();
  });
});
