import { containsMarkdownTable } from "@/folio/markdown";
import { repairMojibake } from "@/folio/mojibake";

type Align = "left" | "center" | "right";

const SKIPPED = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "SVG",
  "BUTTON",
  "INPUT",
  "TEXTAREA",
  "SELECT",
  "META",
  "LINK",
  "HEAD",
]);

function tidy(text: string): string {
  return text
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function cellAlign(cell: Element, col: Element | undefined): Align {
  const style = `${cell.getAttribute("style") ?? ""} ${col?.getAttribute("style") ?? ""}`;
  const align = `${cell.getAttribute("align") ?? ""} ${col?.getAttribute("align") ?? ""}`.toLowerCase();
  if (/text-align\s*:\s*center/i.test(style) || align.includes("center")) return "center";
  if (/text-align\s*:\s*right/i.test(style) || align.includes("right")) return "right";
  return "left";
}

function separator(align: Align): string {
  if (align === "center") return ":---:";
  if (align === "right") return "---:";
  return "---";
}

function inlineChildren(el: HTMLElement): string {
  return [...el.childNodes].map((node) => inlineMarkdown(node)).join("");
}

function inlineMarkdown(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return (node.textContent ?? "").replace(/\u00a0/g, " ").replace(/\|/g, "\\|");
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as HTMLElement;
  const tag = el.tagName;
  if (SKIPPED.has(tag) || el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") return "";
  if (tag === "BR") return " ";
  if (tag === "STRONG" || tag === "B") {
    const inner = inlineChildren(el).trim();
    return inner ? `**${inner}**` : "";
  }
  if (tag === "EM" || tag === "I") {
    const inner = inlineChildren(el).trim();
    return inner ? `*${inner}*` : "";
  }
  if (tag === "CODE") {
    const inner = (el.textContent ?? "").replace(/`/g, "").replace(/\|/g, "\\|").trim();
    return inner ? `\`${inner}\`` : "";
  }
  if (tag === "A") {
    const href = el.getAttribute("href") ?? "";
    const text = inlineChildren(el).replace(/\s+/g, " ").trim() || href;
    if (/^https?:\/\//i.test(href) || href.startsWith("mailto:")) return `[${text}](${href})`;
    return text;
  }
  if (tag === "IMG") return el.getAttribute("alt") ?? "";
  return inlineChildren(el);
}

function tableToMarkdown(table: HTMLTableElement): string {
  const cols = [...table.querySelectorAll("colgroup col")];
  const rows: string[][] = [];
  const aligns: Align[][] = [];

  for (const tr of table.querySelectorAll("tr")) {
    const line: string[] = [];
    const rowAlign: Align[] = [];
    let colIndex = 0;
    for (const cell of [...tr.children].filter((el) => el.tagName === "TD" || el.tagName === "TH")) {
      const span = Math.min(8, Math.max(1, Number(cell.getAttribute("colspan") || 1) || 1));
      const text = inlineMarkdown(cell).replace(/\s+/g, " ").trim();
      line.push(text);
      rowAlign.push(cellAlign(cell, cols[colIndex]));
      for (let extra = 1; extra < span; extra += 1) {
        line.push("");
        rowAlign.push("left");
      }
      colIndex += span;
    }
    if (line.length > 0) {
      rows.push(line);
      aligns.push(rowAlign);
    }
  }

  if (rows.length === 0) return "";
  const width = Math.max(...rows.map((row) => row.length));
  if (width < 2) return "";
  const padded = rows.map((row) => {
    const next = row.slice();
    while (next.length < width) next.push("");
    return next;
  });
  const headerAlign = aligns[0] ?? [];
  const sep = Array.from({ length: width }, (_, index) => separator(headerAlign[index] ?? "left"));
  const body = padded.slice(1);
  return [
    `| ${padded[0]?.join(" | ")} |`,
    `| ${sep.join(" | ")} |`,
    ...body.map((row) => `| ${row.join(" | ")} |`),
  ].join("\n");
}

function hasBlockChild(el: HTMLElement): boolean {
  return [...el.children].some((child) =>
    /^(DIV|P|TABLE|UL|OL|PRE|BLOCKQUOTE|H[1-6]|HR|SECTION|ARTICLE|LI)$/.test(child.tagName),
  );
}

function listMarkdown(list: HTMLElement): string {
  const ordered = list.tagName === "OL";
  const items = [...list.children].filter((child) => child.tagName === "LI");
  const lines = items.map((item) => {
    const checkbox = item.querySelector(":scope > input[type='checkbox']");
    const text = [...item.childNodes]
      .filter((node) => {
        if (node.nodeType !== Node.ELEMENT_NODE) return true;
        const tag = (node as HTMLElement).tagName;
        return tag !== "UL" && tag !== "OL";
      })
      .map((node) => inlineMarkdown(node))
      .join("")
      .replace(/\s+/g, " ")
      .trim();
    const nested = [...item.children]
      .filter((child) => child.tagName === "UL" || child.tagName === "OL")
      .map((child) => listMarkdown(child as HTMLElement))
      .join("");
    const box = checkbox ? `[${checkbox.hasAttribute("checked") ? "x" : " "}] ` : "";
    const marker = ordered ? "1. " : "- ";
    return `${marker}${box}${text}${nested ? `\n${nested.trimEnd()}` : ""}`;
  });
  return lines.join("\n");
}

function blockMarkdown(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as HTMLElement;
  const tag = el.tagName;
  if (SKIPPED.has(tag) || el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true") return "";
  if (tag === "TABLE") return `\n\n${tableToMarkdown(el as HTMLTableElement)}\n\n`;
  if (tag === "BR") return "\n";
  if (tag === "HR") return "\n\n---\n\n";
  if (tag === "PRE") {
    const code = el.querySelector("code");
    const lang = code?.className.match(/language-([\w-]+)/)?.[1] ?? "";
    const text = (code ?? el).textContent ?? "";
    return `\n\n\`\`\`${lang}\n${text.replace(/\n$/, "")}\n\`\`\`\n\n`;
  }
  if (/^H[1-6]$/.test(tag)) {
    const level = Number(tag.slice(1));
    return `\n\n${"#".repeat(level)} ${inlineChildren(el).replace(/\s+/g, " ").trim()}\n\n`;
  }
  if (tag === "P" || tag === "BLOCKQUOTE") {
    const text = inlineChildren(el).replace(/[ \t]+\n/g, "\n").trim();
    if (!text) return "";
    if (tag === "BLOCKQUOTE") return `\n\n${text.split("\n").map((line) => `> ${line}`).join("\n")}\n\n`;
    return `\n\n${text}\n\n`;
  }
  if (tag === "UL" || tag === "OL") return `\n\n${listMarkdown(el)}\n\n`;
  if (tag === "DIV" || tag === "SECTION" || tag === "ARTICLE" || tag === "BODY") {
    if (!hasBlockChild(el)) {
      const text = inlineChildren(el).replace(/\s+/g, " ").trim();
      return text ? `\n\n${text}\n\n` : "";
    }
    return [...el.childNodes].map((child) => blockMarkdown(child)).join("");
  }
  return inlineMarkdown(el);
}

function htmlToMarkdown(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  return tidy([...doc.body.childNodes].map((node) => blockMarkdown(node)).join(""));
}

function splitTabs(line: string): string[] {
  return line.split("\t").map((cell) => cell.replace(/\u00a0/g, " ").trim().replace(/\|/g, "\\|"));
}

function rowsToMarkdown(rows: string[][]): string | null {
  if (rows.length < 2) return null;
  const width = rows[0]?.length ?? 0;
  if (width < 2 || rows.some((row) => row.length !== width)) return null;
  const sep = Array.from({ length: width }, () => "---");
  return [`| ${rows[0]?.join(" | ")} |`, `| ${sep.join(" | ")} |`, ...rows.slice(1).map((row) => `| ${row.join(" | ")} |`)].join(
    "\n",
  );
}

function convertTabRegions(plain: string): string | null {
  const lines = plain.split("\n");
  const out: string[] = [];
  let changed = false;
  let index = 0;
  while (index < lines.length) {
    const line = lines[index] ?? "";
    if (line.includes("\t") && splitTabs(line).length >= 2) {
      const run: string[] = [];
      while (index < lines.length && (lines[index] ?? "").includes("\t") && splitTabs(lines[index] ?? "").length >= 2) {
        run.push(lines[index] ?? "");
        index += 1;
      }
      const table = rowsToMarkdown(run.map((row) => splitTabs(row)));
      if (table) {
        out.push(table);
        changed = true;
        continue;
      }
      out.push(...run);
      continue;
    }
    out.push(line);
    index += 1;
  }
  return changed ? tidy(out.join("\n")) : null;
}

function splitLoose(line: string): string[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return null;
  let text = trimmed;
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|")) text = text.slice(0, -1);
  const cells = text.split("|").map((cell) => cell.trim().replace(/\|/g, "\\|"));
  if (cells.length < 2 || cells.some((cell) => /^:?-+:?$/.test(cell))) return null;
  return cells;
}

function convertLoosePipes(plain: string): string | null {
  const lines = plain.split("\n");
  const content = lines.map((line) => line.trim()).filter((line) => line !== "");
  if (content.length < 2 || content.length !== lines.filter((line) => line.trim() !== "").length) return null;
  const rows = content.map((line) => splitLoose(line));
  if (rows.some((row) => row == null)) return null;
  return rowsToMarkdown(rows as string[][]);
}

export function pasteAsMarkdown(html: string, plain: string): string | null {
  const text = repairMojibake(plain.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\u2028/g, "\n").replace(/\u00a0/g, " "));
  if (containsMarkdownTable(text)) return text.trim();

  const markup = repairMojibake(html.trim() || (text.includes("<table") ? text : ""));
  if (markup && /<table[\s>]/i.test(markup)) {
    const converted = htmlToMarkdown(markup);
    if (containsMarkdownTable(converted)) return converted;
  }

  return convertTabRegions(text) ?? convertLoosePipes(text);
}
