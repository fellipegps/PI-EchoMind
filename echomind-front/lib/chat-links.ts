/**
 * Transforma endereços soltos nas respostas do chat em links clicáveis.
 *
 * O react-markdown sem GFM só cria links para a sintaxe [texto](url) ou <url>;
 * o modelo costuma escrever o endereço puro, que aparecia como texto comum.
 */

// http(s)://... ou www.... até um espaço ou caractere que não faz parte de URL.
const URL_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"'`【】]+/gi;
// Pontuação que encerra a frase, e não o endereço.
const TRAILING_PUNCTUATION = /[.,;:!?'"»”’]+$/;

export type TextPart = { type: "text"; value: string } | { type: "link"; value: string; href: string };

function trimUrl(raw: string): string {
  let url = raw.replace(TRAILING_PUNCTUATION, "");
  // Fecha parênteses só quando o endereço abriu um, como em páginas da Wikipédia.
  while (url.endsWith(")") && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) {
    url = url.slice(0, -1).replace(TRAILING_PUNCTUATION, "");
  }
  return url;
}

export function splitTextLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let cursor = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = trimUrl(match[0]);
    const start = match.index ?? 0;
    if (!url || url.toLowerCase() === "www.") continue;
    if (start > cursor) parts.push({ type: "text", value: text.slice(cursor, start) });
    const href = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    parts.push({ type: "link", value: url, href });
    cursor = start + url.length;
  }
  if (cursor < text.length) parts.push({ type: "text", value: text.slice(cursor) });
  return parts;
}

type MarkdownNode = {
  type: string;
  value?: string;
  url?: string;
  children?: MarkdownNode[];
};

const SKIPPED_NODES = new Set(["link", "linkReference", "definition", "code", "inlineCode", "html"]);

function linkifyChildren(node: MarkdownNode): void {
  if (!node.children || SKIPPED_NODES.has(node.type)) return;
  node.children = node.children.flatMap((child) => {
    if (child.type !== "text" || !child.value) {
      linkifyChildren(child);
      return [child];
    }
    return splitTextLinks(child.value).map((part): MarkdownNode => (
      part.type === "text"
        ? { type: "text", value: part.value }
        : { type: "link", url: part.href, children: [{ type: "text", value: part.value }] }
    ));
  });
}

/** Plugin remark: cria nós de link para URLs escritas como texto comum. */
export function remarkLinkifyUrls() {
  return (tree: MarkdownNode) => linkifyChildren(tree);
}
