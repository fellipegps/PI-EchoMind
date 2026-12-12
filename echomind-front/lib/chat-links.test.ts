import { describe, expect, it } from "vitest";

import { splitTextLinks } from "./chat-links";

describe("splitTextLinks", () => {
  it("separa um endereço puro do texto ao redor", () => {
    const url = "https://www.ovg.org.br/site/wp-content/uploads/2026/06/PROBEM-Edital-01-2026-Processo-Seletivo-2026-2-retificado.pdf";
    expect(splitTextLinks(`Veja o edital: ${url}.`)).toEqual([
      { type: "text", value: "Veja o edital: " },
      { type: "link", value: url, href: url },
      { type: "text", value: "." },
    ]);
  });

  it("completa endereços iniciados por www com https", () => {
    expect(splitTextLinks("Acesse www.teste.local/cursos, por favor")).toEqual([
      { type: "text", value: "Acesse " },
      { type: "link", value: "www.teste.local/cursos", href: "https://www.teste.local/cursos" },
      { type: "text", value: ", por favor" },
    ]);
  });

  it("não engole o parêntese que fecha a frase", () => {
    expect(splitTextLinks("(consulte https://teste.local)")).toEqual([
      { type: "text", value: "(consulte " },
      { type: "link", value: "https://teste.local", href: "https://teste.local" },
      { type: "text", value: ")" },
    ]);
  });

  it("mantém texto sem endereço intacto", () => {
    expect(splitTextLinks("Sem links aqui.")).toEqual([{ type: "text", value: "Sem links aqui." }]);
  });

  it("ignora protocolos que não são http", () => {
    expect(splitTextLinks("javascript:alert(1)")).toEqual([{ type: "text", value: "javascript:alert(1)" }]);
  });
});
