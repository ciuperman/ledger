import { Fragment, type ReactNode } from "react";

type ListItem = { text: string; checked?: boolean };

type Block =
  | { type: "h"; level: number; text: string }
  | { type: "p"; lines: string[] }
  | { type: "code"; lang: string; text: string }
  | { type: "quote"; lines: string[] }
  | { type: "ul"; items: ListItem[] }
  | { type: "ol"; items: string[] }
  | { type: "hr" }
  | { type: "table"; header: string[]; align: Array<"left" | "center" | "right">; rows: string[][] };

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
    buf += text[i];
  }
  cells.push(buf.trim());
  return cells;
}

function columnAlign(line: string): Array<"left" | "center" | "right"> | null {
  if (!line.includes("|") && !line.includes("-")) return null;
  const cells = splitRow(line);
  if (cells.length < 2 && !line.trim().startsWith("|")) return null;
  if (cells.length === 0 || cells.some((cell) => !/^:?-+:?$/.test(cell))) return null;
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

export function containsMarkdownTable(source: string): boolean {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  for (let index = 0; index < lines.length - 1; index += 1) {
    if (isTableStart(lines[index] ?? "", lines[index + 1] ?? "")) return true;
  }
  return false;
}

function isBlockStart(line: string): boolean {
  return (
    line.startsWith("```") ||
    /^(#{1,6})\s+/.test(line) ||
    /^(-{3,}|\*{3,}|_{3,})\s*$/.test(line) ||
    line.startsWith(">") ||
    /^\s*[-*+]\s+/.test(line) ||
    /^\s*\d+[.)]\s+/.test(line)
  );
}

function parseBlocks(source: string): Block[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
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
      blocks.push({ type: "code", lang, text: buf.join("\n") });
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})\s*$/.test(line.trim())) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      blocks.push({ type: "h", level: heading[1]?.length ?? 1, text: heading[2] ?? "" });
      i += 1;
      continue;
    }

    if (line.startsWith(">")) {
      const buf: string[] = [];
      while (i < lines.length && (lines[i] ?? "").startsWith(">")) {
        buf.push((lines[i] ?? "").replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "quote", lines: buf });
      continue;
    }

    if (/^\s*[-*+]\s+/.test(line)) {
      const items: ListItem[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i] ?? "")) {
        const raw = (lines[i] ?? "").replace(/^\s*[-*+]\s+/, "");
        const task = /^\[([ xX])]\s*(.*)$/.exec(raw);
        if (task) items.push({ text: task[2] ?? "", checked: task[1]?.toLowerCase() === "x" });
        else items.push({ text: raw });
        i += 1;
      }
      blocks.push({ type: "ul", items });
      continue;
    }

    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i] ?? "")) {
        items.push((lines[i] ?? "").replace(/^\s*\d+[.)]\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "ol", items });
      continue;
    }

    if (isTableStart(line, lines[i + 1] ?? "")) {
      const header = splitRow(line);
      const align = columnAlign(lines[i + 1] ?? "") ?? [];
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && (lines[i] ?? "").trim() !== "" && (lines[i] ?? "").includes("|")) {
        const row = splitRow(lines[i] ?? "");
        if (columnAlign(lines[i] ?? "")) break;
        rows.push(header.map((_, col) => row[col] ?? ""));
        i += 1;
      }
      blocks.push({ type: "table", header, align, rows });
      continue;
    }

    const buf: string[] = [];
    while (
      i < lines.length &&
      (lines[i] ?? "").trim() !== "" &&
      !isBlockStart(lines[i] ?? "") &&
      !isTableStart(lines[i] ?? "", lines[i + 1] ?? "")
    ) {
      buf.push(lines[i] ?? "");
      i += 1;
    }
    blocks.push({ type: "p", lines: buf });
  }

  return blocks;
}

function safeUrl(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol === "http:" || url.protocol === "https:" || url.protocol === "mailto:") {
      return url.href;
    }
  } catch {
    return null;
  }
  return null;
}

function boundaryBefore(text: string, index: number): boolean {
  if (index <= 0) return true;
  return /[\s([{"'`]/.test(text[index - 1] ?? "");
}

function renderInline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = [];
  let buf = "";
  let n = 0;

  const flush = () => {
    if (!buf) return;
    out.push(buf);
    buf = "";
  };

  const emit = (node: ReactNode) => {
    flush();
    out.push(<Fragment key={`${key}-${n}`}>{node}</Fragment>);
    n += 1;
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i] ?? "";

    if (ch === "\\" && i + 1 < text.length && "*_`~[]\\".includes(text[i + 1] ?? "")) {
      buf += text[i + 1];
      i += 2;
      continue;
    }

    if (ch === "`") {
      const end = text.indexOf("`", i + 1);
      if (end > i) {
        emit(<code>{text.slice(i + 1, end)}</code>);
        i = end + 1;
        continue;
      }
    }

    if (text.startsWith("**", i) || text.startsWith("__", i)) {
      const marker = text.slice(i, i + 2);
      const end = text.indexOf(marker, i + 2);
      if (end !== -1) {
        emit(<strong>{renderInline(text.slice(i + 2, end), `${key}b${n}`)}</strong>);
        i = end + 2;
        continue;
      }
    }

    if (text.startsWith("~~", i)) {
      const end = text.indexOf("~~", i + 2);
      if (end !== -1) {
        emit(<s>{renderInline(text.slice(i + 2, end), `${key}s${n}`)}</s>);
        i = end + 2;
        continue;
      }
    }

    if (text.startsWith("![", i)) {
      const altEnd = text.indexOf("](", i + 2);
      const urlEnd = altEnd === -1 ? -1 : text.indexOf(")", altEnd + 2);
      if (altEnd !== -1 && urlEnd !== -1) {
        const href = safeUrl(text.slice(altEnd + 2, urlEnd));
        if (href) {
          emit(<img src={href} alt={text.slice(i + 2, altEnd)} />);
          i = urlEnd + 1;
          continue;
        }
      }
    }

    if (ch === "[") {
      const labelEnd = text.indexOf("](", i + 1);
      const urlEnd = labelEnd === -1 ? -1 : text.indexOf(")", labelEnd + 2);
      if (labelEnd !== -1 && urlEnd !== -1) {
        const href = safeUrl(text.slice(labelEnd + 2, urlEnd));
        if (href) {
          emit(
            <a href={href} target="_blank" rel="noopener noreferrer">
              {renderInline(text.slice(i + 1, labelEnd), `${key}a${n}`)}
            </a>,
          );
          i = urlEnd + 1;
          continue;
        }
      }
    }

    if (
      (ch === "*" || ch === "_") &&
      text[i + 1] &&
      text[i + 1] !== ch &&
      text[i + 1] !== " " &&
      (ch === "*" || boundaryBefore(text, i))
    ) {
      const end = text.indexOf(ch, i + 1);
      if (end > i + 1 && text[end - 1] !== " " && text[end + 1] !== ch) {
        emit(<em>{renderInline(text.slice(i + 1, end), `${key}e${n}`)}</em>);
        i = end + 1;
        continue;
      }
    }

    const auto = /^(https?:\/\/[^\s<]+)/.exec(text.slice(i));
    if (auto?.[1]) {
      const raw = auto[1].replace(/[),.;:!?]+$/, "");
      const href = safeUrl(raw);
      if (href) {
        emit(
          <a href={href} target="_blank" rel="noopener noreferrer">
            {raw}
          </a>,
        );
        i += raw.length;
        continue;
      }
    }

    buf += ch;
    i += 1;
  }

  flush();
  return out;
}

function alignClass(align: "left" | "center" | "right" | undefined): string {
  if (align === "center") return "text-center";
  if (align === "right") return "text-right";
  return "text-left";
}

function Lines({ lines, id }: { lines: string[]; id: string }) {
  return lines.map((line, index) => (
    <Fragment key={`${id}-${index}`}>
      {index > 0 && <br />}
      {renderInline(line, `${id}-${index}`)}
    </Fragment>
  ));
}

function Heading({ level, text, id }: { level: number; text: string; id: string }) {
  const content = renderInline(text, id);
  if (level <= 1) return <h1>{content}</h1>;
  if (level === 2) return <h2>{content}</h2>;
  if (level === 3) return <h3>{content}</h3>;
  if (level === 4) return <h4>{content}</h4>;
  if (level === 5) return <h5>{content}</h5>;
  return <h6>{content}</h6>;
}

export function Markdown({ source }: { source: string }) {
  const blocks = parseBlocks(source);
  if (blocks.length === 0) {
    return <p className="empty-preview">Nothing to preview yet.</p>;
  }

  return (
    <div className="md">
      {blocks.map((block, index) => {
        const id = `b${index}`;
        if (block.type === "h") return <Heading key={id} id={id} level={block.level} text={block.text} />;
        if (block.type === "p") {
          return (
            <p key={id}>
              <Lines id={id} lines={block.lines} />
            </p>
          );
        }
        if (block.type === "quote") {
          return (
            <blockquote key={id}>
              <Lines id={id} lines={block.lines} />
            </blockquote>
          );
        }
        if (block.type === "hr") return <hr key={id} />;
        if (block.type === "table") {
          return (
            <div key={id} className="table-scroll">
              <table>
                <thead>
                  <tr>
                    {block.header.map((cell, col) => (
                      <th key={`${id}-h-${col}`} className={alignClass(block.align[col])}>
                        {renderInline(cell, `${id}-h-${col}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, rowIndex) => (
                    <tr key={`${id}-r-${rowIndex}`}>
                      {row.map((cell, col) => (
                        <td key={`${id}-c-${rowIndex}-${col}`} className={alignClass(block.align[col])}>
                          {renderInline(cell, `${id}-c-${rowIndex}-${col}`)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        if (block.type === "code") {
          return (
            <pre key={id}>
              {block.lang ? <span className="code-lang">{block.lang}</span> : null}
              <code>{block.text}</code>
            </pre>
          );
        }
        if (block.type === "ol") {
          return (
            <ol key={id}>
              {block.items.map((item, itemIndex) => (
                <li key={`${id}-${itemIndex}`}>{renderInline(item, `${id}-${itemIndex}`)}</li>
              ))}
            </ol>
          );
        }
        const tasks = block.items.some((item) => item.checked !== undefined);
        return (
          <ul key={id} className={tasks ? "tasks" : undefined}>
            {block.items.map((item, itemIndex) => (
              <li key={`${id}-${itemIndex}`}>
                {item.checked !== undefined ? (
                  <input type="checkbox" checked={item.checked} readOnly tabIndex={-1} aria-hidden="true" />
                ) : null}
                <span>{renderInline(item.text, `${id}-${itemIndex}`)}</span>
              </li>
            ))}
          </ul>
        );
      })}
    </div>
  );
}
