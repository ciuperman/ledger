import { repairMojibake } from "@/folio/mojibake";

export type Align = "left" | "center" | "right";

export type ColumnSpec =
  | { kind: "pick"; options: string[] }
  | { kind: "number" }
  | { kind: "formula"; formula: string }
  | { kind: "batch"; prefix: string; pad: number; next: number };

export type EditorBlock =
  | { id: string; kind: "p" | "h1" | "h2" | "h3" | "quote" | "ul" | "ol"; text: string }
  | { id: string; kind: "todo"; text: string; checked: boolean }
  | { id: string; kind: "code"; text: string; lang: string }
  | { id: string; kind: "hr" }
  | { id: string; kind: "table"; rows: string[][]; align: Align[]; cols?: Array<ColumnSpec | null> };

function uid(): string {
  return crypto.randomUUID();
}

function splitRow(line: string): string[] {
  let text = line.trim();
  if (text.startsWith("|")) text = text.slice(1);
  if (text.endsWith("|")) text = text.slice(0, -1);
  const cells: string[] = [];
  let buf = "";
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === "\\" && text[i + 1] === "|") {
      buf += "|";
      i += 1;
      continue;
    }
    if (text[i] === "|") {
      cells.push(buf.trim());
      buf = "";
      continue;
    }
    buf += text[i] ?? "";
  }
  cells.push(buf.trim());
  return cells;
}

function columnAlign(line: string): Align[] | null {
  if (!line.includes("|") && !line.includes("-")) return null;
  const cells = splitRow(line);
  if (cells.length === 0 || cells.some((cell) => !/^:?-+:?$/.test(cell))) return null;
  if (cells.length < 2 && !line.trim().startsWith("|")) return null;
  return cells.map((cell) => {
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) return "center";
    if (right) return "right";
    return "left";
  });
}

function isTableStart(line: string, next: string): boolean {
  if (!line.includes("|")) return false;
  const header = splitRow(line);
  const align = columnAlign(next);
  return header.length >= 2 && align !== null && align.length === header.length;
}

function isStructural(line: string): boolean {
  return (
    line.startsWith("```") ||
    /^(#{1,6})\s+/.test(line) ||
    /^(-{3,}|\*{3,}|_{3,})\s*$/.test(line) ||
    line.startsWith(">") ||
    /^\s*[-*+]\s+/.test(line) ||
    /^\s*\d+[.)]\s+/.test(line)
  );
}

export function markdownToEditorBlocks(source: string): EditorBlock[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: EditorBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "") {
      i += 1;
      continue;
    }

    if (line.startsWith("```")) {
      const lang = line.slice(3).trim();
      const buf: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? "").startsWith("```")) {
        buf.push(lines[i] ?? "");
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ id: uid(), kind: "code", lang, text: repairMojibake(buf.join("\n")) });
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line.trim())) {
      blocks.push({ id: uid(), kind: "hr" });
      i += 1;
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1]?.length ?? 1;
      const kind = level <= 1 ? "h1" : level === 2 ? "h2" : "h3";
      blocks.push({ id: uid(), kind, text: repairMojibake(heading[2] ?? "") });
      i += 1;
      continue;
    }

    if (line.startsWith(">")) {
      const buf: string[] = [];
      while (i < lines.length && (lines[i] ?? "").startsWith(">")) {
        buf.push((lines[i] ?? "").replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ id: uid(), kind: "quote", text: repairMojibake(buf.join("\n")) });
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i] ?? "")) {
        const raw = (lines[i] ?? "").replace(/^\s*[-*+]\s+/, "");
        const task = /^\[([ xX])]\s*(.*)$/.exec(raw);
        if (task) {
          blocks.push({
            id: uid(),
            kind: "todo",
            checked: task[1]?.toLowerCase() === "x",
            text: repairMojibake(task[2] ?? ""),
          });
        } else {
          blocks.push({ id: uid(), kind: "ul", text: repairMojibake(raw) });
        }
        i += 1;
      }
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i] ?? "")) {
        blocks.push({
          id: uid(),
          kind: "ol",
          text: repairMojibake((lines[i] ?? "").replace(/^\s*\d+[.)]\s+/, "")),
        });
        i += 1;
      }
      continue;
    }

    if (isTableStart(line, lines[i + 1] ?? "")) {
      const header = splitRow(line).map((cell) => repairMojibake(cell));
      const align = columnAlign(lines[i + 1] ?? "") ?? [];
      const rows: string[][] = [header];
      i += 2;
      while (i < lines.length && (lines[i] ?? "").trim() !== "" && (lines[i] ?? "").includes("|")) {
        if (isColumnLine(lines[i] ?? "")) break;
        if (columnAlign(lines[i] ?? "")) break;
        const row = splitRow(lines[i] ?? "");
        rows.push(header.map((_, col) => repairMojibake(row[col] ?? "")));
        i += 1;
      }
      let cols: Array<ColumnSpec | null> | undefined;
      if (isColumnLine(lines[i] ?? "")) {
        cols = parseCols(lines[i] ?? "", header.length);
        i += 1;
      }
      blocks.push({ id: uid(), kind: "table", rows, align, cols });
      continue;
    }

    const buf: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? "").trim() !== "" &&
      !isStructural(lines[i] ?? "") &&
      !isTableStart(lines[i] ?? "", lines[i + 1] ?? "")
    ) {
      buf.push(lines[i] ?? "");
      i += 1;
    }
    blocks.push({ id: uid(), kind: "p", text: repairMojibake(buf.join("\n")) });
  }

  if (blocks.length === 0) {
    return [
      { id: uid(), kind: "h1", text: "" },
      { id: uid(), kind: "p", text: "" },
    ];
  }
  return blocks;
}

function listKind(kind: EditorBlock["kind"]): boolean {
  return kind === "ul" || kind === "ol" || kind === "todo";
}

function emptyText(block: EditorBlock): boolean {
  if (block.kind === "hr" || block.kind === "table") return false;
  return block.text.trim() === "" && (block.kind !== "code" || block.lang === "");
}

export function editorBlocksToMarkdown(blocks: EditorBlock[]): string {
  const chunks: { text: string; tight: boolean }[] = [];
  let number = 1;
  let previousList = false;

  for (const block of blocks) {
    if (block.kind !== "ol") number = 1;
    if (emptyText(block) && block.kind !== "code") {
      previousList = false;
      continue;
    }

    let text = "";
    let tight = false;
    if (block.kind === "h1") text = `# ${block.text}`;
    else if (block.kind === "h2") text = `## ${block.text}`;
    else if (block.kind === "h3") text = `### ${block.text}`;
    else if (block.kind === "p") text = block.text;
    else if (block.kind === "quote") {
      text = block.text
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n");
    } else if (block.kind === "ul") {
      text = `- ${block.text}`;
      tight = previousList;
    } else if (block.kind === "todo") {
      text = `- [${block.checked ? "x" : " "}] ${block.text}`;
      tight = previousList;
    } else if (block.kind === "ol") {
      text = `${number}. ${block.text}`;
      number += 1;
      tight = previousList;
    } else if (block.kind === "code") {
      if (block.text.trim() === "" && block.lang === "") continue;
      text = `\`\`\`${block.lang}\n${block.text}\n\`\`\``;
    } else if (block.kind === "hr") text = "---";
    else if (block.kind === "table") text = tableMarkdown(block.rows, block.align, block.cols);

    if (!text) continue;
    chunks.push({ text, tight });
    previousList = listKind(block.kind);
  }

  return chunks
    .map((chunk, index) => (index === 0 ? chunk.text : `${chunk.tight ? "\n" : "\n\n"}${chunk.text}`))
    .join("")
    .trim();
}

function tableMarkdown(rows: string[][], align: Align[], cols?: Array<ColumnSpec | null>): string {
  const width = Math.max(2, ...rows.map((row) => row.length), align.length);
  const norm = (rows.length > 0 ? rows : [["", ""]]).map((row) => {
    const next = row.map((cell) => cell.replace(/\|/g, "\\|").replace(/\n/g, " "));
    while (next.length < width) next.push("");
    return next;
  });
  const sep = Array.from({ length: width }, (_, index) => {
    const side = align[index] ?? "left";
    if (side === "center") return ":---:";
    if (side === "right") return "---:";
    return "---";
  });
  const body = norm.slice(1);
  const table = [`| ${norm[0]?.join(" | ")} |`, `| ${sep.join(" | ")} |`, ...body.map((row) => `| ${row.join(" | ")} |`)].join("\n");
  const extra = serializeCols(cols, width);
  return extra ? `${table}\n${extra}` : table;
}

function isColumnLine(line: string): boolean {
  const trimmed = line.trim();
  return (trimmed.startsWith("[[picks:") || trimmed.startsWith("[[cols:")) && trimmed.endsWith("]]");
}

function escapeOpt(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/;/g, "\\;");
}

function splitEscaped(input: string, sep: string): string[] {
  const out: string[] = [];
  let buf = "";
  for (let i = 0; i < input.length; i += 1) {
    if (input[i] === "\\" && input[i + 1]) {
      buf += input[i + 1];
      i += 1;
      continue;
    }
    if (input.startsWith(sep, i)) {
      out.push(buf);
      buf = "";
      i += sep.length - 1;
      continue;
    }
    buf += input[i] ?? "";
  }
  out.push(buf);
  return out;
}

function parseCols(line: string, width: number): Array<ColumnSpec | null> {
  const cols: Array<ColumnSpec | null> = Array.from({ length: width }, () => null);
  const trimmed = line.trim();
  const legacy = trimmed.startsWith("[[picks:");
  const body = trimmed.slice(legacy ? "[[picks:".length : "[[cols:".length, -2);
  for (const part of splitEscaped(body, ";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    const index = Number(part.slice(0, eq));
    if (!Number.isInteger(index) || index < 0 || index >= width) continue;
    cols[index] = legacy ? legacyPick(part.slice(eq + 1)) : parseSpec(part.slice(eq + 1));
  }
  return cols;
}

function legacyPick(payload: string): ColumnSpec {
  return {
    kind: "pick",
    options: splitEscaped(payload, "|")
      .map((option) => repairMojibake(option.trim()))
      .filter(Boolean),
  };
}

function parseSpec(payload: string): ColumnSpec | null {
  const bits = splitEscaped(payload, "|");
  const kind = bits[0];
  if (kind === "pick") {
    return { kind: "pick", options: bits.slice(1).map((option) => repairMojibake(option.trim())).filter(Boolean) };
  }
  if (kind === "number") return { kind: "number" };
  if (kind === "formula") return { kind: "formula", formula: repairMojibake(bits.slice(1).join("|")) };
  if (kind === "batch") {
    const pad = Number(bits[2]);
    const next = Number(bits[3]);
    return {
      kind: "batch",
      prefix: repairMojibake(bits[1] ?? "B-"),
      pad: Number.isFinite(pad) && pad > 0 ? Math.min(8, Math.floor(pad)) : 3,
      next: Number.isFinite(next) && next > 0 ? Math.floor(next) : 1,
    };
  }
  return null;
}

function serializeCols(cols: Array<ColumnSpec | null> | undefined, width: number): string {
  if (!cols) return "";
  const parts: string[] = [];
  for (let index = 0; index < width; index += 1) {
    const spec = cols[index];
    if (!spec) continue;
    parts.push(`${index}=${serializeSpec(spec)}`);
  }
  return parts.length > 0 ? `[[cols:${parts.join(";")}]]` : "";
}

function serializeSpec(spec: ColumnSpec): string {
  if (spec.kind === "number") return "number";
  if (spec.kind === "pick") return `pick|${spec.options.map(escapeOpt).join("|")}`;
  if (spec.kind === "formula") return `formula|${escapeOpt(spec.formula)}`;
  return `batch|${escapeOpt(spec.prefix)}|${spec.pad}|${spec.next}`;
}

export function emptyTable(): EditorBlock {
  return {
    id: uid(),
    kind: "table",
    rows: [
      ["", ""],
      ["", ""],
    ],
    align: ["left", "left"],
    cols: [null, null],
  };
}

export function recipeTable(): EditorBlock {
  const headers = ["Categorie", "Rețetă", "Ingredient", "Cant.", "Unit.", "Factor", "Scalat"];
  const rows = [
    headers,
    ...Array.from({ length: 8 }, () => headers.map((_, index) => (index === 5 ? "1" : ""))),
  ];
  return {
    id: uid(),
    kind: "table",
    rows,
    align: headers.map(() => "left" as Align),
    cols: [
      { kind: "pick", options: ["Grain spawn", "Substrat", "Agar TC", "Agar ciuperci"] },
      null,
      null,
      { kind: "number" },
      { kind: "pick", options: ["g", "ml", "L", "kg"] },
      { kind: "number" },
      { kind: "formula", formula: "{Cant.}*{Factor}" },
    ],
  };
}

function escapeHtml(text: string): string {
  const amp = "&" + "amp;";
  const lt = "&" + "lt;";
  const gt = "&" + "gt;";
  return text.replace(/&/g, amp).replace(/</g, lt).replace(/>/g, gt);
}

export function inlineToHtml(src: string): string {
  const clean = repairMojibake(src);
  let html = "";
  let i = 0;
  while (i < clean.length) {
    if (clean[i] === "\n") {
      html += "<br>";
      i += 1;
      continue;
    }
    if (clean.startsWith("**", i) || clean.startsWith("__", i)) {
      const marker = clean.slice(i, i + 2);
      const end = clean.indexOf(marker, i + 2);
      if (end > i + 2) {
        html += `<strong>${inlineToHtml(clean.slice(i + 2, end))}</strong>`;
        i = end + 2;
        continue;
      }
    }
    if ((clean[i] === "*" || clean[i] === "_") && clean[i + 1] !== clean[i]) {
      const end = clean.indexOf(clean[i] ?? "", i + 1);
      if (end > i + 1 && clean[end - 1] !== " ") {
        html += `<em>${inlineToHtml(clean.slice(i + 1, end))}</em>`;
        i = end + 1;
        continue;
      }
    }
    if (clean[i] === "`") {
      const end = clean.indexOf("`", i + 1);
      if (end > i) {
        html += `<code>${escapeHtml(clean.slice(i + 1, end))}</code>`;
        i = end + 1;
        continue;
      }
    }
    const link = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/.exec(clean.slice(i));
    if (link?.[1] && link[2]) {
      html += `<a href="${escapeHtml(link[2])}">${escapeHtml(link[1])}</a>`;
      i += link[0].length;
      continue;
    }
    let j = i;
    while (j < clean.length && !"\n*_`[".includes(clean[j] ?? "")) j += 1;
    if (j === i) {
      html += escapeHtml(clean[i] ?? "");
      i += 1;
    } else {
      html += escapeHtml(clean.slice(i, j));
      i = j;
    }
  }
  return html;
}

function nodeToMarkdown(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return (node.textContent ?? "").replace(/\u00a0/g, " ");
  if (node.nodeType !== Node.ELEMENT_NODE) return "";
  const el = node as HTMLElement;
  const tag = el.tagName;
  if (tag === "BR") return "\n";
  const inner = [...el.childNodes].map((child) => nodeToMarkdown(child)).join("");
  if (tag === "STRONG" || tag === "B") return inner ? `**${inner}**` : "";
  if (tag === "EM" || tag === "I") return inner ? `*${inner}*` : "";
  if (tag === "CODE") {
    const code = (el.textContent ?? "").replace(/`/g, "");
    return code ? `\`${code}\`` : "";
  }
  if (tag === "A") {
    const href = el.getAttribute("href") ?? "";
    const label = inner.trim();
    if (/^https?:\/\//i.test(href)) return `[${label || href}](${href})`;
    return label;
  }
  if (tag === "DIV" || tag === "P") return inner;
  return inner;
}

export function htmlToInline(root: ParentNode): string {
  const parts: string[] = [];
  for (const node of root.childNodes) {
    const block =
      node.nodeType === Node.ELEMENT_NODE &&
      ((node as HTMLElement).tagName === "DIV" || (node as HTMLElement).tagName === "P");
    if (block && parts.length > 0 && !parts[parts.length - 1]?.endsWith("\n")) parts.push("\n");
    parts.push(nodeToMarkdown(node));
  }
  const text = parts.join("");
  if (text === "\n") return "";
  return text;
}

export function slashQuery(text: string): string | null {
  if (!text.startsWith("/")) return null;
  if (/[\n/]/.test(text.slice(1))) return null;
  return text.slice(1);
}

export function stripSlash(text: string): string {
  return slashQuery(text) === null ? text : "";
}
