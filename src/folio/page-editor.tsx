import { useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import {
  ChevronsUpDown,
  Beaker,
  Check,
  Code,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Plus,
  Table,
  TextQuote,
  Type,
  X,
} from "lucide-react";
import { pasteAsMarkdown } from "@/folio/clipboard-markdown";
import {
  editorBlocksToMarkdown,
  emptyTable,
  recipeTable,
  htmlToInline,
  inlineToHtml,
  markdownToEditorBlocks,
  slashQuery,
  stripSlash,
  type Align,
  type ColumnSpec,
  type EditorBlock,
} from "@/folio/blocks";
import { formatBatch, rowFormula, sanitizeNumber } from "@/folio/formula";
import { keepVisible, visibleBottom } from "@/folio/keyboard";
import { repairMojibake } from "@/folio/mojibake";
import { containsMarkdownTable } from "@/folio/markdown";
import { cn } from "@/lib/utils";

export type PageEditorHandle = { focus: () => void };

type CommandId = "p" | "h1" | "h2" | "h3" | "ul" | "ol" | "todo" | "quote" | "code" | "hr" | "table" | "recipe";

const COMMANDS: { id: CommandId; label: string; keywords: string; icon: typeof Type }[] = [
  { id: "p", label: "Text", keywords: "paragraph text", icon: Type },
  { id: "h1", label: "Heading 1", keywords: "h1 title", icon: Heading1 },
  { id: "h2", label: "Heading 2", keywords: "h2", icon: Heading2 },
  { id: "h3", label: "Heading 3", keywords: "h3", icon: Heading3 },
  { id: "ul", label: "Bulleted list", keywords: "bullet ul list", icon: List },
  { id: "ol", label: "Numbered list", keywords: "number ol list", icon: ListOrdered },
  { id: "todo", label: "To-do", keywords: "todo task check", icon: ListChecks },
  { id: "quote", label: "Quote", keywords: "quote", icon: TextQuote },
  { id: "code", label: "Code", keywords: "code", icon: Code },
  { id: "hr", label: "Divider", keywords: "hr line divider", icon: Minus },
  { id: "table", label: "Table", keywords: "table grid", icon: Table },
  { id: "recipe", label: "Recipe table", keywords: "reteta rețetă recipe agar spawn ingredient substrat", icon: Beaker },
];

type MenuState = {
  blockId: string;
  query: string;
  index: number;
  top: number;
  left: number;
  openUp: boolean;
};

type FocusTarget = { id: string; where: "start" | "end" | number };

function filterCommands(query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return COMMANDS;
  return COMMANDS.filter(
    (command) => command.label.toLowerCase().includes(q) || command.keywords.includes(q) || command.id.startsWith(q),
  );
}

function placeCaret(el: HTMLElement, where: FocusTarget["where"]) {
  const sel = window.getSelection();
  if (!sel) return;
  if (where === "start" || where === "end") {
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(where === "start");
    sel.removeAllRanges();
    sel.addRange(range);
    return;
  }
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let left = where;
  let node = walker.nextNode();
  while (node) {
    const len = node.textContent?.length ?? 0;
    if (left <= len) {
      const range = document.createRange();
      range.setStart(node, left);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
      return;
    }
    left -= len;
    node = walker.nextNode();
  }
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(false);
  sel.removeAllRanges();
  sel.addRange(range);
}

function caretAt(el: HTMLElement, edge: "start" | "end"): boolean {
  const sel = window.getSelection();
  if (!sel?.isCollapsed || !sel.rangeCount || !el.contains(sel.anchorNode)) return false;
  const range = sel.getRangeAt(0);
  const probe = range.cloneRange();
  probe.selectNodeContents(el);
  if (edge === "start") probe.setEnd(range.startContainer, range.startOffset);
  else probe.setStart(range.endContainer, range.endOffset);
  return probe.toString().length === 0;
}

function splitEditable(el: HTMLElement): [string, string] | null {
  const sel = window.getSelection();
  if (!sel?.rangeCount || !el.contains(sel.anchorNode)) return null;
  const range = sel.getRangeAt(0);
  const before = range.cloneRange();
  before.selectNodeContents(el);
  before.setEnd(range.startContainer, range.startOffset);
  const after = range.cloneRange();
  after.selectNodeContents(el);
  after.setStart(range.endContainer, range.endOffset);
  const lead = document.createElement("div");
  const tail = document.createElement("div");
  lead.appendChild(before.cloneContents());
  tail.appendChild(after.cloneContents());
  return [htmlToInline(lead), htmlToInline(tail)];
}

function insertBreak(el: HTMLElement) {
  const sel = window.getSelection();
  if (!sel?.rangeCount) return;
  const range = sel.getRangeAt(0);
  range.deleteContents();
  const br = document.createElement("br");
  range.insertNode(br);
  range.setStartAfter(br);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

function insertPlain(el: HTMLElement, text: string) {
  const sel = window.getSelection();
  if (!sel?.rangeCount) {
    el.append(document.createTextNode(text));
    return;
  }
  const range = sel.getRangeAt(0);
  if (!el.contains(range.startContainer)) return;
  range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

function visibleLength(markdown: string): number {
  const el = document.createElement("div");
  el.innerHTML = inlineToHtml(markdown);
  return el.textContent?.length ?? 0;
}

function withText(block: EditorBlock, text: string): EditorBlock {
  if (block.kind === "hr" || block.kind === "table") return block;
  return { ...block, text };
}

function hasText(block: EditorBlock): block is Exclude<EditorBlock, { kind: "hr" } | { kind: "table" }> {
  return block.kind !== "hr" && block.kind !== "table";
}

function Editable({
  text,
  placeholder,
  label,
  blockId,
  controls,
  activeDescendant,
  className,
  onText,
  onKeyDown,
  onPaste,
}: {
  text: string;
  placeholder: string;
  label: string;
  blockId: string;
  controls?: string;
  activeDescendant?: string;
  className?: string;
  onText: (text: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  onPaste: (event: ClipboardEvent<HTMLDivElement>) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useRef(text);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (seen.current === text && el.dataset.ready === "1") return;
    if (document.activeElement === el && htmlToInline(el) === text) {
      seen.current = text;
      return;
    }
    seen.current = text;
    el.innerHTML = inlineToHtml(text);
    el.dataset.ready = "1";
  }, [text]);

  return (
    <div className="relative min-w-0 flex-1">
      {text === "" ? (
        <span className="page-placeholder pointer-events-none absolute inset-x-0 top-0 text-folio-faint" aria-hidden="true">
          {placeholder}
        </span>
      ) : null}
      <div
        ref={ref}
        data-block-id={blockId}
        role="textbox"
        aria-label={label}
        aria-multiline="true"
        aria-controls={controls}
        aria-activedescendant={activeDescendant}
        className={cn("page-text", className)}
        contentEditable
        suppressContentEditableWarning
        spellCheck
        autoCapitalize="sentences"
        onInput={(event) => {
          const next = htmlToInline(event.currentTarget);
          seen.current = next;
          onText(next);
        }}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        onClick={(event) => {
          const link = (event.target as HTMLElement).closest("a");
          if (link && !(event.metaKey || event.ctrlKey)) event.preventDefault();
        }}
      />
    </div>
  );
}

export function PageEditor({
  noteId,
  value,
  editorRef,
  onChange,
}: {
  noteId: string;
  value: string;
  editorRef: RefObject<PageEditorHandle | null>;
  onChange: (markdown: string) => void;
}) {
  const [blocks, setBlocks] = useState(() => markdownToEditorBlocks(repairMojibake(value)));
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  const pendingFocus = useRef<FocusTarget | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef(noteId);

  if (noteRef.current !== noteId) {
    noteRef.current = noteId;
    setBlocks(markdownToEditorBlocks(repairMojibake(value)));
    setMenu(null);
  }

  useLayoutEffect(() => {
    let changed = false;
    const next = blocks.map((block) => {
      if (block.kind === "hr") return block;
      if (block.kind === "table") {
        let dirty = false;
        const rows = block.rows.map((row) =>
          row.map((cell) => {
            const healed = repairMojibake(cell);
            if (healed !== cell) dirty = true;
            return healed;
          }),
        );
        const cols = block.cols?.map((spec) => {
          if (!spec) return spec;
          if (spec.kind === "pick") {
            const options = spec.options.map((option) => repairMojibake(option));
            if (options.some((option, index) => option !== spec.options[index])) {
              dirty = true;
              return { ...spec, options };
            }
          }
          if (spec.kind === "formula") {
            const formula = repairMojibake(spec.formula);
            if (formula !== spec.formula) {
              dirty = true;
              return { ...spec, formula };
            }
          }
          if (spec.kind === "batch") {
            const prefix = repairMojibake(spec.prefix);
            if (prefix !== spec.prefix) {
              dirty = true;
              return { ...spec, prefix };
            }
          }
          return spec;
        });
        return dirty ? ((changed = true), { ...block, rows, cols }) : block;
      }
      const text = repairMojibake(block.text);
      if (text === block.text) return block;
      changed = true;
      return { ...block, text };
    });
    if (!changed) return;
    setBlocks(next);
    onChange(editorBlocksToMarkdown(next));
  }, [blocks, onChange]);

  useLayoutEffect(() => {
    const pending = pendingFocus.current;
    if (!pending) return;
    pendingFocus.current = null;
    const el = rootRef.current?.querySelector(`[data-block-id="${CSS.escape(pending.id)}"]`);
    if (!(el instanceof HTMLElement)) return;
    el.focus();
    if (el.isContentEditable) placeCaret(el, pending.where);
    keepVisible(el);
  }, [focusTick, blocks]);

  useLayoutEffect(() => {
    const handle: PageEditorHandle = {
      focus() {
        const el = rootRef.current?.querySelector("[data-block-id]");
        if (el instanceof HTMLElement) el.focus();
      },
    };
    editorRef.current = handle;
    return () => {
      if (editorRef.current === handle) editorRef.current = null;
    };
  }, [editorRef]);

  function commit(next: EditorBlock[], focus?: FocusTarget) {
    if (focus) {
      pendingFocus.current = focus;
      setFocusTick((tick) => tick + 1);
    }
    setBlocks(next);
    onChange(editorBlocksToMarkdown(next));
  }

  function updateText(id: string, text: string, element: HTMLElement) {
    const current = blocks.find((block) => block.id === id);
    const query = current?.kind === "code" ? null : slashQuery(text);
    const next = blocks.map((block) => (block.id === id ? withText(block, text) : block));
    setBlocks(next);
    onChange(editorBlocksToMarkdown(next));
    if (query === null) {
      setMenu((current) => (current?.blockId === id ? null : current));
      return;
    }
    const rect = element.getBoundingClientRect();
    const openUp = visibleBottom() - rect.bottom < 240;
    setMenu({
      blockId: id,
      query,
      index: 0,
      top: openUp ? rect.top - 8 : rect.bottom + 6,
      left: Math.max(12, Math.min(rect.left, window.innerWidth - 268)),
      openUp,
    });
  }

  function applyCommand(blockId: string, command: CommandId) {
    setMenu(null);
    const next = blocks.map((block) => {
      if (block.id !== blockId) return block;
      const text = hasText(block) ? stripSlash(block.text) : "";
      if (command === "hr") return { id: block.id, kind: "hr" as const };
      if (command === "table") return { ...emptyTable(), id: block.id };
      if (command === "recipe") return { ...recipeTable(), id: block.id };
      if (command === "todo") return { id: block.id, kind: "todo" as const, text, checked: false };
      if (command === "code") return { id: block.id, kind: "code" as const, text, lang: "" };
      return { id: block.id, kind: command, text };
    });
    const focus = command === "table" || command === "recipe" ? { id: `${blockId}:0:0`, where: "start" as const } : command === "hr" ? undefined : { id: blockId, where: "end" as const };
    commit(next, focus);
  }

  function insertAfter(blockId: string, incoming: EditorBlock[], replaceEmpty: boolean) {
    const fresh = incoming.map((block) => ({ ...block, id: crypto.randomUUID() }));
    if (fresh.length === 0) return;
    const idx = blocks.findIndex((block) => block.id === blockId);
    const current = blocks[idx];
    const empty = current && hasText(current) && current.text.trim() === "";
    const next = blocks.slice();
    if (idx < 0) next.push(...fresh);
    else if (empty && replaceEmpty) next.splice(idx, 1, ...fresh);
    else next.splice(idx + 1, 0, ...fresh);
    const first = fresh[0];
    if (!first) return;
    const focusId = first.kind === "table" ? `${first.id}:0:0` : first.id;
    commit(next, { id: focusId, where: "start" });
  }

  function insertMarkdown(blockId: string, markdown: string) {
    const incoming = markdownToEditorBlocks(markdown).filter((block) => !(hasText(block) && block.text.trim() === ""));
    insertAfter(blockId, incoming, true);
  }

  function addParagraph(afterId?: string) {
    const block: EditorBlock = { id: crypto.randomUUID(), kind: "p", text: "" };
    if (!afterId) {
      commit([...blocks, block], { id: block.id, where: "start" });
      return;
    }
    const idx = blocks.findIndex((item) => item.id === afterId);
    const next = blocks.slice();
    next.splice(Math.max(idx, 0) + 1, 0, block);
    commit(next, { id: block.id, where: "start" });
  }

  function removeBlock(id: string) {
    const idx = blocks.findIndex((block) => block.id === id);
    const prev = blocks[idx - 1];
    let next = blocks.filter((block) => block.id !== id);
    if (next.length === 0) {
      const block: EditorBlock = { id: crypto.randomUUID(), kind: "p", text: "" };
      commit([block], { id: block.id, where: "start" });
      return;
    }
    const focus = prev ?? next[0];
    if (focus) commit(next, { id: focus.id, where: "end" });
    else commit(next);
  }

  function onBlockKey(event: KeyboardEvent<HTMLDivElement>, block: EditorBlock) {
    if (event.altKey) return;
    const el = event.currentTarget;
    const options = menu?.blockId === block.id ? filterCommands(menu.query) : [];

    if (menu?.blockId === block.id) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const delta = event.key === "ArrowDown" ? 1 : -1;
        setMenu((current) =>
          current
            ? { ...current, index: (current.index + delta + Math.max(options.length, 1)) % Math.max(options.length, 1) }
            : current,
        );
        return;
      }
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        const command = options[menu.index];
        if (command) applyCommand(block.id, command.id);
        else setMenu(null);
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setMenu(null);
        return;
      }
    }

    if (event.key === "Enter" && (event.shiftKey || block.kind === "code")) {
      event.preventDefault();
      insertBreak(el);
      updateText(block.id, htmlToInline(el), el);
      return;
    }

    if (event.key === "Enter") {
      event.preventDefault();
      const parts = splitEditable(el);
      if (!parts || !hasText(block)) return;
      const [before, after] = parts;
      const listLike = block.kind === "ul" || block.kind === "ol" || block.kind === "todo" || block.kind === "quote";
      if (listLike && before.trim() === "" && after.trim() === "") {
        const next = blocks.map((item) => (item.id === block.id ? { id: item.id, kind: "p" as const, text: "" } : item));
        commit(next, { id: block.id, where: "start" });
        return;
      }
      const nextKind = listLike ? block.kind : "p";
      const id = crypto.randomUUID();
      const created: EditorBlock =
        nextKind === "todo"
          ? { id, kind: "todo", text: after, checked: false }
          : nextKind === "ul" || nextKind === "ol" || nextKind === "quote"
            ? { id, kind: nextKind, text: after }
            : { id, kind: "p", text: after };
      const idx = blocks.findIndex((item) => item.id === block.id);
      const next = blocks.slice();
      next.splice(idx, 1, withText(block, before), created);
      commit(next, { id: created.id, where: "start" });
      return;
    }

    if (event.key === "Backspace" && caretAt(el, "start")) {
      const idx = blocks.findIndex((item) => item.id === block.id);
      const prev = blocks[idx - 1];
      if (!hasText(block)) return;
      if (block.text === "") {
        if (!prev) return;
        event.preventDefault();
        removeBlock(block.id);
        return;
      }
      if (prev && hasText(prev) && prev.kind !== "code" && block.kind !== "code") {
        event.preventDefault();
        const offset = visibleLength(prev.text);
        const merged = withText(prev, `${prev.text}${block.text}`);
        const next = blocks.flatMap((item) => (item.id === prev.id ? [merged] : item.id === block.id ? [] : [item]));
        commit(next, { id: prev.id, where: offset });
      }
    }

    if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !event.shiftKey) {
      const edge = event.key === "ArrowUp" ? "start" : "end";
      if (!caretAt(el, edge)) return;
      const idx = blocks.findIndex((item) => item.id === block.id);
      const neighbor = blocks[idx + (event.key === "ArrowUp" ? -1 : 1)];
      if (!neighbor) return;
      event.preventDefault();
      const id = neighbor.kind === "table" ? `${neighbor.id}:0:0` : neighbor.id;
      pendingFocus.current = { id, where: event.key === "ArrowUp" ? "end" : "start" };
      setFocusTick((tick) => tick + 1);
    }
  }

  function onBlockPaste(event: ClipboardEvent<HTMLDivElement>, blockId: string) {
    const html = event.clipboardData.getData("text/html");
    const plain = event.clipboardData.getData("text/plain");
    const converted = pasteAsMarkdown(html, plain);
    if (converted && containsMarkdownTable(converted)) {
      event.preventDefault();
      insertMarkdown(blockId, converted);
      return;
    }
    event.preventDefault();
    const el = event.currentTarget;
    if (plain.includes("\n") && !blockId.includes(":")) {
      event.preventDefault();
      const parts = splitEditable(event.currentTarget) ?? ["", ""];
      const lines = plain.replace(/\r\n/g, "\n").split("\n");
      const current = blocks.find((block) => block.id === blockId);
      if (!current || !hasText(current)) return;
      const first = `${parts[0] ?? ""}${lines[0] ?? ""}`;
      const rest = lines.slice(1);
      const created: EditorBlock[] = rest
        .filter((line, index) => line.trim() !== "" || index === rest.length - 1)
        .map((line, index, all) => ({
          id: crypto.randomUUID(),
          kind: "p" as const,
          text: index === all.length - 1 ? `${line}${parts[1] ?? ""}` : line,
        }));
      const idx = blocks.findIndex((block) => block.id === blockId);
      const next = blocks.slice();
      next.splice(idx, 1, withText(current, lines.length === 1 ? `${first}${parts[1] ?? ""}` : first), ...created);
      const focus = created[created.length - 1];
      commit(next, { id: focus?.id ?? blockId, where: "end" });
      return;
    }
    insertPlain(el, plain.replace(/\n/g, " "));
    const owner = blockId.includes(":") ? null : blockId;
    if (owner) updateText(owner, htmlToInline(el), el);
    else {
      const [id, row, col] = blockId.split(":");
      if (!id || row === undefined || col === undefined) return;
      setCell(id, Number(row), Number(col), htmlToInline(el));
    }
  }

  function setCell(blockId: string, row: number, col: number, text: string) {
    const next = blocks.map((block) => {
      if (block.id !== blockId || block.kind !== "table") return block;
      const rows = block.rows.map((cells, r) => (r === row ? cells.map((cell, c) => (c === col ? text : cell)) : cells));
      return { ...block, rows };
    });
    setBlocks(next);
    onChange(editorBlocksToMarkdown(next));
  }

  function moveCell(blockId: string, row: number, col: number, delta: number) {
    const block = blocks.find((item) => item.id === blockId);
    if (!block || block.kind !== "table") return;
    const width = Math.max(...block.rows.map((cells) => cells.length));
    let index = row * width + col + delta;
    if (index < 0) return;
    if (index >= block.rows.length * width) {
      const rows = [...block.rows, Array.from({ length: width }, () => "")];
      const next = blocks.map((item) => (item.id === blockId ? { ...block, rows } : item));
      commit(next, { id: `${blockId}:${rows.length - 1}:0`, where: "start" });
      return;
    }
    const nextRow = Math.floor(index / width);
    const nextCol = index % width;
    pendingFocus.current = { id: `${blockId}:${nextRow}:${nextCol}`, where: "start" };
    setFocusTick((tick) => tick + 1);
  }

  function addRow(blockId: string) {
    const block = blocks.find((item) => item.id === blockId);
    if (!block || block.kind !== "table") return;
    const width = Math.max(2, ...block.rows.map((row) => row.length));
    const cols = padCols(block.cols, width);
    const row = Array.from({ length: width }, () => "");
    cols.forEach((spec, index) => {
      if (spec?.kind !== "batch") return;
      row[index] = formatBatch(spec.prefix, spec.pad, spec.next);
      cols[index] = { ...spec, next: spec.next + 1 };
    });
    const rows = [...block.rows, row];
    commit(
      blocks.map((item) => (item.id === blockId ? { ...block, rows, cols } : item)),
      { id: `${blockId}:${rows.length - 1}:0`, where: "start" },
    );
  }

  function addColumn(blockId: string) {
    const block = blocks.find((item) => item.id === blockId);
    if (!block || block.kind !== "table") return;
    const col = Math.max(...block.rows.map((row) => row.length));
    commit(
      blocks.map((item) =>
        item.id === blockId
          ? {
              ...block,
              rows: block.rows.map((row) => [...row, ""]),
              align: [...block.align, "left" as Align],
              cols: [...padCols(block.cols, col), null],
            }
          : item,
      ),
      { id: `${blockId}:0:${col}`, where: "start" },
    );
  }

  function updateTable(blockId: string, recipe: (table: Extract<EditorBlock, { kind: "table" }>) => EditorBlock) {
    const next = blocks.map((block) => (block.id === blockId && block.kind === "table" ? recipe(block) : block));
    setBlocks(next);
    onChange(editorBlocksToMarkdown(next));
  }

  function setColumnKind(blockId: string, col: number, kind: "text" | "pick" | "number" | "formula" | "batch") {
    updateTable(blockId, (table) => {
      const width = table.rows[0]?.length ?? 0;
      const cols = padCols(table.cols, width);
      const current = cols[col];
      if (kind === "text") {
        cols[col] = null;
        return { ...table, cols };
      }
      if (kind === "pick") {
        if (current?.kind === "pick") return table;
        const values = table.rows.slice(1).map((row) => (row[col] ?? "").trim()).filter(Boolean);
        cols[col] = { kind: "pick", options: [...new Set(values)] };
        return { ...table, cols };
      }
      if (kind === "number") {
        if (current?.kind === "number") return table;
        cols[col] = { kind: "number" };
        return { ...table, cols };
      }
      if (kind === "formula") {
        if (current?.kind === "formula") return table;
        cols[col] = { kind: "formula", formula: "" };
        return { ...table, cols };
      }
      if (current?.kind === "batch") return table;
      const spec: ColumnSpec = { kind: "batch", prefix: "B-", pad: 3, next: 1 };
      const applied = fillBatch(table.rows, col, spec);
      cols[col] = applied.spec;
      return { ...table, cols, rows: applied.rows };
    });
  }

  function setFormula(blockId: string, col: number, formula: string) {
    updateTable(blockId, (table) => {
      const cols = padCols(table.cols, table.rows[0]?.length ?? 0);
      const current = cols[col];
      if (current?.kind !== "formula") return table;
      cols[col] = { ...current, formula };
      return { ...table, cols };
    });
  }

  function setBatch(blockId: string, col: number, patch: { prefix?: string; next?: number }) {
    updateTable(blockId, (table) => {
      const cols = padCols(table.cols, table.rows[0]?.length ?? 0);
      const current = cols[col];
      if (current?.kind !== "batch") return table;
      cols[col] = { ...current, ...patch };
      return { ...table, cols };
    });
  }

  function addPickOption(blockId: string, col: number, option: string, selectRow?: number) {
    const name = option.trim();
    if (!name) return;
    updateTable(blockId, (table) => {
      const cols = padCols(table.cols, table.rows[0]?.length ?? 0);
      const current = cols[col];
      const options = current?.kind === "pick" ? current.options : [];
      cols[col] = { kind: "pick", options: options.includes(name) ? options : [...options, name] };
      if (selectRow === undefined) return { ...table, cols };
      const rows = table.rows.map((row, index) =>
        index === selectRow ? row.map((cell, indexCol) => (indexCol === col ? name : cell)) : row,
      );
      return { ...table, cols, rows };
    });
  }

  function removePickOption(blockId: string, col: number, option: string) {
    updateTable(blockId, (table) => {
      const cols = padCols(table.cols, table.rows[0]?.length ?? 0);
      const current = cols[col];
      if (current?.kind !== "pick") return table;
      cols[col] = { ...current, options: current.options.filter((item) => item !== option) };
      const rows = table.rows.map((row, index) =>
        index === 0 ? row : row.map((cell, indexCol) => (indexCol === col && cell === option ? "" : cell)),
      );
      return { ...table, cols, rows };
    });
  }

  const options = menu ? filterCommands(menu.query) : [];
  let number = 0;

  return (
    <div ref={rootRef} className="page-editor mx-auto flex w-full max-w-3xl flex-col px-5 py-8 md:px-10 md:py-12">
      {blocks.map((block) => {
        if (block.kind === "ol") number += 1;
        else number = 0;
        const menuOpen = menu?.blockId === block.id;
        return (
          <BlockRow key={block.id} kind={block.kind} checked={block.kind === "todo" ? block.checked : undefined}>
            {block.kind === "ul" ? <span className="page-bullet" aria-hidden="true" /> : null}
            {block.kind === "ol" ? <span className="page-number">{number}.</span> : null}
            {block.kind === "todo" ? (
              <button
                type="button"
                aria-label={block.checked ? "Mark not done" : "Mark done"}
                aria-pressed={block.checked}
                onClick={() =>
                  commit(blocks.map((item) => (item.id === block.id && item.kind === "todo" ? { ...item, checked: !item.checked } : item)))
                }
                className="grid size-11 shrink-0 place-items-center"
              >
                <span className={cn("grid size-4 place-items-center rounded-sm border", block.checked ? "border-folio-fg bg-folio-fg text-folio" : "border-folio-line-strong")}>
                  {block.checked ? <Check className="size-3" strokeWidth={2.5} /> : null}
                </span>
              </button>
            ) : null}
            {block.kind === "hr" ? (
              <div
                data-block-id={block.id}
                tabIndex={0}
                role="separator"
                aria-label="Divider"
                className="page-divider"
                onKeyDown={(event) => {
                  if (event.key === "Backspace" || event.key === "Delete") {
                    event.preventDefault();
                    removeBlock(block.id);
                  }
                }}
              />
            ) : null}
            {block.kind === "table" ? (
              <TableBlock
                block={block}
                onCell={(row, col, text) => setCell(block.id, row, col, text)}
                onPaste={(event) => onBlockPaste(event, block.id)}
                onTab={(row, col, delta) => moveCell(block.id, row, col, delta)}
                onAddRow={() => addRow(block.id)}
                onAddColumn={() => addColumn(block.id)}
                onRemove={() => removeBlock(block.id)}
                onSetKind={(col, kind) => setColumnKind(block.id, col, kind)}
                onSetFormula={(col, formula) => setFormula(block.id, col, formula)}
                onSetBatch={(col, patch) => setBatch(block.id, col, patch)}
                onChoose={(row, col, value) => setCell(block.id, row, col, value)}
                onAddOption={(col, option, row) => addPickOption(block.id, col, option, row)}
                onRemoveOption={(col, option) => removePickOption(block.id, col, option)}
                onInsertMarkdown={(markdown) => insertMarkdown(block.id, markdown)}
              />
            ) : null}
            {hasText(block) ? (
              <Editable
                text={block.text}
                blockId={block.id}
                label={blockLabel(block.kind)}
                placeholder={placeholderFor(block.kind, blocks[0]?.id === block.id)}
                controls={menuOpen ? "slash-menu" : undefined}
                activeDescendant={menuOpen && options[menu.index] ? `slash-${options[menu.index]?.id}` : undefined}
                onText={(text) => {
                  const el = rootRef.current?.querySelector(`[data-block-id="${CSS.escape(block.id)}"]`);
                  if (el instanceof HTMLElement) updateText(block.id, text, el);
                }}
                onKeyDown={(event) => onBlockKey(event, block)}
                onPaste={(event) => onBlockPaste(event, block.id)}
              />
            ) : null}
          </BlockRow>
        );
      })}
      <button
        type="button"
        onClick={() => addParagraph()}
        className="mt-2 inline-flex h-11 items-center gap-2 self-start rounded-sm px-1 text-sm text-folio-faint transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:text-folio-fg"
      >
        <Plus className="size-4" strokeWidth={1.75} />
        Add a block
      </button>
      {menu ? (
        <div
          ref={menuRef}
          id="slash-menu"
          role="listbox"
          aria-label="Add a block"
          className="fixed z-30 max-h-64 w-64 overflow-y-auto rounded-lg border border-folio-line bg-folio-elevated p-1"
          style={{ top: menu.top, left: menu.left, transform: menu.openUp ? "translateY(-100%)" : undefined }}
        >
          {options.length === 0 ? (
            <p className="px-3 py-3 text-sm text-folio-muted">Nothing matches.</p>
          ) : (
            options.map((command, index) => {
              const Icon = command.icon;
              return (
                <button
                  key={command.id}
                  id={`slash-${command.id}`}
                  type="button"
                  role="option"
                  aria-selected={index === menu.index}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => applyCommand(menu.blockId, command.id)}
                  className={cn(
                    "flex min-h-11 w-full items-center gap-3 rounded-sm px-2 text-left text-sm",
                    index === menu.index ? "bg-folio text-folio-fg" : "text-folio-muted hover:bg-folio hover:text-folio-fg",
                  )}
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-sm border border-folio-line">
                    <Icon className="size-4" strokeWidth={1.75} />
                  </span>
                  {command.label}
                </button>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}

function TableBlock({
  block,
  onCell,
  onPaste,
  onTab,
  onAddRow,
  onAddColumn,
  onRemove,
  onSetKind,
  onSetFormula,
  onSetBatch,
  onChoose,
  onAddOption,
  onRemoveOption,
  onInsertMarkdown,
}: {
  block: Extract<EditorBlock, { kind: "table" }>;
  onCell: (row: number, col: number, text: string) => void;
  onPaste: (event: ClipboardEvent<HTMLDivElement>) => void;
  onTab: (row: number, col: number, delta: number) => void;
  onAddRow: () => void;
  onAddColumn: () => void;
  onRemove: () => void;
  onSetKind: (col: number, kind: "text" | "pick" | "number" | "formula" | "batch") => void;
  onSetFormula: (col: number, formula: string) => void;
  onSetBatch: (col: number, patch: { prefix?: string; next?: number }) => void;
  onChoose: (row: number, col: number, value: string) => void;
  onAddOption: (col: number, option: string, row?: number) => void;
  onRemoveOption: (col: number, option: string) => void;
  onInsertMarkdown: (markdown: string) => void;
}) {
  const [menu, setMenu] = useState<{ col: number; row: number | "edit"; top: number; left: number; openUp: boolean } | null>(null);
  const [draft, setDraft] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!menu) return;
    function onPointer(event: PointerEvent) {
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (menuRef.current?.contains(target)) return;
      if (target instanceof Element && target.closest("[data-pick-trigger]")) return;
      setMenu(null);
    }
    window.addEventListener("pointerdown", onPointer);
    return () => window.removeEventListener("pointerdown", onPointer);
  }, [menu]);

  function openMenu(anchor: HTMLElement, col: number, row: number | "edit") {
    const rect = anchor.getBoundingClientRect();
    const openUp = visibleBottom() - rect.bottom < 240;
    setDraft("");
    setMenu({
      col,
      row,
      openUp,
      top: openUp ? rect.top - 8 : rect.bottom + 6,
      left: Math.max(12, Math.min(rect.left, window.innerWidth - 248)),
    });
  }

  const menuSpec = menu ? (block.cols?.[menu.col] ?? null) : null;
  const menuOptions = menuSpec?.kind === "pick" ? menuSpec.options : [];

  return (
    <div className="flex min-w-0 flex-1 items-start gap-1">
      <div className="min-w-0 flex-1">
        <div className="notion-table">
          <table>
            <tbody>
              {block.rows.map((row, r) => (
                <tr key={`${block.id}-${r}`} data-header={r === 0 ? "true" : undefined}>
                  {row.map((cell, c) => {
                    const spec = block.cols?.[c] ?? null;
                    const kind = spec?.kind ?? "text";
                    const measured = kind === "number" || kind === "formula" || kind === "batch";
                    return (
                      <td key={`${block.id}-${r}-${c}`} className={cn(alignClass(block.align[c]), r > 0 && measured && "text-right")}>
                        {r === 0 ? (
                          <div className="flex items-start">
                            <Editable
                              text={cell}
                              blockId={`${block.id}:${r}:${c}`}
                              label={`Header ${c + 1}`}
                              placeholder="Column"
                              className="min-w-0 flex-1"
                              onText={(text) => onCell(r, c, text)}
                              onPaste={(event) => {
                                const html = event.clipboardData.getData("text/html");
                                const plain = event.clipboardData.getData("text/plain");
                                const converted = pasteAsMarkdown(html, plain);
                                if (converted && containsMarkdownTable(converted)) {
                                  onPaste(event);
                                  return;
                                }
                                event.preventDefault();
                                insertPlain(event.currentTarget, plain.replace(/\s+/g, " ").trim());
                                onCell(r, c, htmlToInline(event.currentTarget));
                              }}
                              onKeyDown={(event) => {
                                if (event.key === "Tab") {
                                  event.preventDefault();
                                  onTab(r, c, event.shiftKey ? -1 : 1);
                                } else if (event.key === "Enter" && !event.shiftKey) {
                                  event.preventDefault();
                                  onTab(r, c, row.length);
                                }
                              }}
                            />
                            <button
                              type="button"
                              data-pick-trigger
                              aria-pressed={kind !== "text"}
                              aria-label={`Column type for ${cell || `column ${c + 1}`}`}
                              onClick={(event) => {
                                if (menu?.col === c && menu.row === "edit") {
                                  setMenu(null);
                                  return;
                                }
                                openMenu(event.currentTarget, c, "edit");
                              }}
                              className={cn("grid size-11 shrink-0 place-items-center", kind !== "text" ? "text-folio-fg" : "text-folio-faint")}
                            >
                              <ChevronsUpDown className="size-4" strokeWidth={1.75} />
                            </button>
                          </div>
                        ) : kind === "pick" ? (
                          <button
                            type="button"
                            data-block-id={`${block.id}:${r}:${c}`}
                            data-pick-trigger
                            aria-haspopup="listbox"
                            aria-expanded={menu?.col === c && menu.row === r}
                            onClick={(event) => {
                              if (menu?.col === c && menu.row === r) {
                                setMenu(null);
                                return;
                              }
                              openMenu(event.currentTarget, c, r);
                            }}
                            onKeyDown={(event) => {
                              if (event.key === "Tab") {
                                event.preventDefault();
                                setMenu(null);
                                onTab(r, c, event.shiftKey ? -1 : 1);
                              } else if (event.key === "Enter" || event.key === "ArrowDown") {
                                event.preventDefault();
                                openMenu(event.currentTarget, c, r);
                              }
                            }}
                            onPaste={(event) => {
                              const html = event.clipboardData.getData("text/html");
                              const plain = event.clipboardData.getData("text/plain");
                              const converted = pasteAsMarkdown(html, plain);
                              if (converted && containsMarkdownTable(converted)) {
                                event.preventDefault();
                                onInsertMarkdown(converted);
                                return;
                              }
                              event.preventDefault();
                              const one = plain.split("\n").map((line) => line.trim()).find(Boolean);
                              if (one) onAddOption(c, one, r);
                            }}
                            className="pick-cell"
                          >
                            <span className={cn("min-w-0 flex-1 truncate", cell ? "text-folio-fg" : "text-folio-faint")}>{cell || "Choose"}</span>
                            <ChevronsUpDown className="size-4 shrink-0 text-folio-faint" strokeWidth={1.75} />
                          </button>
                        ) : kind === "number" ? (
                          <input
                            data-block-id={`${block.id}:${r}:${c}`}
                            inputMode="decimal"
                            aria-label={`Row ${r}, column ${c + 1}`}
                            value={cell}
                            onChange={(event) => onCell(r, c, sanitizeNumber(event.target.value))}
                            onKeyDown={(event) => {
                              if (event.key === "Tab") {
                                event.preventDefault();
                                onTab(r, c, event.shiftKey ? -1 : 1);
                              } else if (event.key === "Enter") {
                                event.preventDefault();
                                onTab(r, c, row.length);
                              }
                            }}
                            className="cell-input"
                          />
                        ) : kind === "formula" || kind === "batch" ? (
                          <div
                            data-block-id={`${block.id}:${r}:${c}`}
                            tabIndex={0}
                            aria-label={kind === "batch" ? `Batch ${cell || "empty"}` : `Formula result`}
                            onKeyDown={(event) => {
                              if (event.key === "Tab") {
                                event.preventDefault();
                                onTab(r, c, event.shiftKey ? -1 : 1);
                              } else if (event.key === "Enter") {
                                event.preventDefault();
                                onTab(r, c, row.length);
                              }
                            }}
                            className="pick-cell justify-end tabular-nums"
                          >
                            {kind === "formula" ? rowFormula(block.rows, block.cols, r, c) : cell}
                          </div>
                        ) : (
                          <Editable
                            text={cell}
                            blockId={`${block.id}:${r}:${c}`}
                            label={`Row ${r}, column ${c + 1}`}
                            placeholder=""
                            onText={(text) => onCell(r, c, text)}
                            onPaste={(event) => {
                              const html = event.clipboardData.getData("text/html");
                              const plain = event.clipboardData.getData("text/plain");
                              const converted = pasteAsMarkdown(html, plain);
                              if (converted && containsMarkdownTable(converted)) {
                                onPaste(event);
                                return;
                              }
                              event.preventDefault();
                              insertPlain(event.currentTarget, plain.replace(/\s+/g, " ").trim());
                              onCell(r, c, htmlToInline(event.currentTarget));
                            }}
                            onKeyDown={(event) => {
                              if (event.key === "Tab") {
                                event.preventDefault();
                                onTab(r, c, event.shiftKey ? -1 : 1);
                              } else if (event.key === "Enter" && !event.shiftKey) {
                                event.preventDefault();
                                onTab(r, c, row.length);
                              }
                            }}
                          />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button
          type="button"
          onClick={onAddRow}
          className="mt-1 inline-flex h-11 items-center gap-2 rounded-sm px-2 text-sm text-folio-faint transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:text-folio-fg"
        >
          <Plus className="size-4" strokeWidth={1.75} />
          Add row
        </button>
      </div>
      <div className="flex shrink-0 flex-col">
        <button
          type="button"
          aria-label="Remove table"
          onClick={onRemove}
          className="grid size-11 place-items-center rounded-sm text-folio-faint transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-folio-elevated hover:text-folio-fg"
        >
          <X className="size-4" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          aria-label="Add column"
          onClick={onAddColumn}
          className="grid size-11 place-items-center rounded-sm text-folio-faint transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-folio-elevated hover:text-folio-fg"
        >
          <Plus className="size-4" strokeWidth={1.75} />
        </button>
      </div>
      {menu ? (
        <div
          ref={menuRef}
          role="listbox"
          aria-label="Column"
          className="fixed z-30 max-h-96 w-64 overflow-y-auto rounded-lg border border-folio-line bg-folio-elevated p-1"
          style={{ top: menu.top, left: menu.left, transform: menu.openUp ? "translateY(-100%)" : undefined }}
        >
          {menu.row === "edit" ? (
            <>
              {(
                [
                  ["text", "Text"],
                  ["pick", "Pick list"],
                  ["number", "Number"],
                  ["formula", "Formula"],
                  ["batch", "Batch no"],
                ] as const
              ).map(([kind, label]) => {
                const active = (menuSpec?.kind ?? "text") === kind;
                return (
                  <button
                    key={kind}
                    type="button"
                    aria-pressed={active}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => onSetKind(menu.col, kind)}
                    className={cn(
                      "flex min-h-11 w-full items-center gap-2 rounded-sm px-2 text-left text-sm",
                      active ? "bg-folio text-folio-fg" : "text-folio-muted hover:bg-folio hover:text-folio-fg",
                    )}
                  >
                    <Check className={cn("size-4 shrink-0", active ? "opacity-100" : "opacity-0")} strokeWidth={1.75} />
                    {label}
                  </button>
                );
              })}
              {menuSpec?.kind === "pick" ? (
                <div className="mt-1 border-t border-folio-line pt-1">
                  {menuOptions.length === 0 ? <p className="px-3 py-2 text-sm text-folio-muted">Add an option, then pick it in the cells.</p> : null}
                  {menuOptions.map((option) => (
                    <div key={option} className="flex items-center">
                      <span className="min-w-0 flex-1 truncate px-3 text-sm">{option}</span>
                      <button
                        type="button"
                        aria-label={`Remove ${option}`}
                        onPointerDown={(event) => event.preventDefault()}
                        onClick={() => onRemoveOption(menu.col, option)}
                        className="grid size-11 shrink-0 place-items-center text-folio-faint hover:text-folio-fg"
                      >
                        <X className="size-4" strokeWidth={1.75} />
                      </button>
                    </div>
                  ))}
                  <form
                    className="p-1"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const name = draft.trim();
                      if (!name) return;
                      onAddOption(menu.col, name);
                      setDraft("");
                    }}
                  >
                    <input
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      placeholder="Add option"
                      aria-label="Add option"
                      className="h-11 w-full rounded-sm bg-folio px-3 text-base text-folio-fg outline-none placeholder:text-folio-faint"
                    />
                  </form>
                </div>
              ) : null}
              {menuSpec?.kind === "formula" ? (
                <label className="mt-1 block border-t border-folio-line p-2">
                  <span className="mb-1 block text-xs text-folio-faint">Uses other columns, like {"{Qty} * {Price}"}</span>
                  <input
                    value={menuSpec.formula}
                    onChange={(event) => onSetFormula(menu.col, event.target.value)}
                    placeholder="{Qty} * {Price}"
                    aria-label="Formula"
                    autoFocus={menuSpec.formula === ""}
                    className="h-11 w-full rounded-sm bg-folio px-3 text-base text-folio-fg outline-none placeholder:text-folio-faint"
                  />
                </label>
              ) : null}
              {menuSpec?.kind === "batch" ? (
                <div className="mt-1 border-t border-folio-line p-2">
                  <label className="block">
                    <span className="mb-1 block text-xs text-folio-faint">Prefix</span>
                    <input
                      value={menuSpec.prefix}
                      onChange={(event) => onSetBatch(menu.col, { prefix: event.target.value })}
                      aria-label="Batch prefix"
                      className="h-11 w-full rounded-sm bg-folio px-3 text-base text-folio-fg outline-none"
                    />
                  </label>
                  <label className="mt-2 block">
                    <span className="mb-1 block text-xs text-folio-faint">Next number</span>
                    <input
                      inputMode="numeric"
                      value={String(menuSpec.next)}
                      onChange={(event) => {
                        const next = Number(event.target.value.replace(/\D/g, ""));
                        if (next > 0) onSetBatch(menu.col, { next });
                      }}
                      aria-label="Next batch number"
                      className="h-11 w-full rounded-sm bg-folio px-3 text-base text-folio-fg outline-none"
                    />
                  </label>
                  <p className="mt-2 text-xs text-folio-muted">Next row: {formatBatch(menuSpec.prefix, menuSpec.pad, menuSpec.next)}</p>
                </div>
              ) : null}
            </>
          ) : (
            <>
              {menuOptions.length === 0 ? <p className="px-3 py-3 text-sm text-folio-muted">Add an option from the column header.</p> : null}
              {menuOptions.map((option) => {
                const selected = typeof menu.row === "number" && block.rows[menu.row]?.[menu.col] === option;
                return (
                  <button
                    key={option}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={() => {
                      if (typeof menu.row !== "number") return;
                      onChoose(menu.row, menu.col, option);
                      setMenu(null);
                    }}
                    className={cn(
                      "flex min-h-11 w-full items-center gap-2 rounded-sm px-2 text-left text-sm",
                      selected ? "bg-folio text-folio-fg" : "text-folio-fg hover:bg-folio",
                    )}
                  >
                    <Check className={cn("size-4 shrink-0", selected ? "opacity-100" : "opacity-0")} strokeWidth={1.75} />
                    <span className="truncate">{option}</span>
                  </button>
                );
              })}
              <form
                className="border-t border-folio-line p-1"
                onSubmit={(event) => {
                  event.preventDefault();
                  const name = draft.trim();
                  if (!name || typeof menu.row !== "number") return;
                  onAddOption(menu.col, name, menu.row);
                  setDraft("");
                  setMenu(null);
                }}
              >
                <input
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder="Add option"
                  aria-label="Add option"
                  autoFocus={menuOptions.length === 0}
                  className="h-11 w-full rounded-sm bg-folio px-3 text-base text-folio-fg outline-none placeholder:text-folio-faint"
                />
              </form>
              {typeof menu.row === "number" && block.rows[menu.row]?.[menu.col] ? (
                <button
                  type="button"
                  onClick={() => {
                    if (typeof menu.row !== "number") return;
                    onChoose(menu.row, menu.col, "");
                    setMenu(null);
                  }}
                  className="flex min-h-11 w-full items-center rounded-sm px-3 text-left text-sm text-folio-muted hover:bg-folio hover:text-folio-fg"
                >
                  Clear
                </button>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

function BlockRow({
  kind,
  checked,
  children,
}: {
  kind: EditorBlock["kind"];
  checked?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="page-row" data-kind={kind} data-checked={checked ? "true" : undefined}>
      {children}
    </div>
  );
}

function placeholderFor(kind: EditorBlock["kind"], first: boolean): string {
  if (kind === "h1" && first) return "New page";
  if (kind === "h1") return "Heading 1";
  if (kind === "h2") return "Heading 2";
  if (kind === "h3") return "Heading 3";
  if (kind === "quote") return "Quote";
  if (kind === "code") return "Code";
  if (kind === "ul" || kind === "ol") return "List";
  if (kind === "todo") return "To-do";
  return "Type / for commands";
}

function blockLabel(kind: EditorBlock["kind"]): string {
  if (kind === "h1") return "Title";
  if (kind === "h2") return "Heading 2";
  if (kind === "h3") return "Heading 3";
  if (kind === "ul") return "Bulleted list";
  if (kind === "ol") return "Numbered list";
  if (kind === "todo") return "To-do";
  if (kind === "quote") return "Quote";
  if (kind === "code") return "Code";
  return "Text";
}

function alignClass(align: Align | undefined): string {
  if (align === "center") return "text-center";
  if (align === "right") return "text-right";
  return "text-left";
}

function padCols(cols: Array<ColumnSpec | null> | undefined, width: number): Array<ColumnSpec | null> {
  const next = cols ? [...cols] : [];
  while (next.length < width) next.push(null);
  return next;
}

function fillBatch(rows: string[][], col: number, spec: Extract<ColumnSpec, { kind: "batch" }>) {
  let next = spec.next;
  const escaped = spec.prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`^${escaped}(\\d+)$`);
  const out = rows.map((row, index) => {
    if (index === 0) return row;
    const current = (row[col] ?? "").trim();
    if (current) {
      const match = pattern.exec(current);
      if (match?.[1]) next = Math.max(next, Number(match[1]) + 1);
      return row;
    }
    const value = formatBatch(spec.prefix, spec.pad, next);
    next += 1;
    return row.map((cell, indexCol) => (indexCol === col ? value : cell));
  });
  return { rows: out, spec: { ...spec, next } };
}
