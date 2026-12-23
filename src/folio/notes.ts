import { formatDistanceToNowStrict } from "date-fns";
import { repairMojibake } from "@/folio/mojibake";

export type Note = {
  id: string;
  body: string;
  createdAt: number;
  updatedAt: number;
};

export type Persisted = {
  version: 1;
  notes: Note[];
  activeId: string | null;
  preview: boolean;
  docked: boolean;
};

const KEY = "folio.notes.v1";

const WELCOME = `# Welcome to Folio

A quiet page. Type / to add a heading, a list, or a table. Notes stay in this browser.

## A short sample

- **Bold**, *italic*, and \`code\`
- [ ] A task you can check
- [x] Already done
- [Markdown basics](https://www.markdownguide.org/basic-syntax/)

> The page is the note.

---

\`\`\`
A bit of code.
\`\`\`

| Item | Count |
| --- | ---: |
| Coffee | 2 |
| Bread | 1 |
`;

const MARKET = `# Saturday market

A short list, still just text.

- [x] Coffee
- [ ] Flowers for the table
- [ ] A notebook, if the good ones are out
`;

const HALF = `# Half-formed

The sentence you almost forget is usually the one worth keeping.

Leave it here. It will still be here tomorrow.
`;

export function sortNotes(notes: Note[]): Note[] {
  return [...notes].sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
}

export function stripMd(input: string): string {
  return input
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^>\s?/gm, "")
    .replace(/^[-*+]\s+\[[ xX]]\s+/gm, "· ")
    .replace(/^[-*+]\s+/gm, "· ")
    .replace(/^\d+[.)]\s+/gm, "")
    .replace(/^\s*\|?\s*:?-{1,}:?\s*(?:\|\s*:?-{1,}:?\s*)+\|?\s*$/gm, " ")
    .replace(/\|/g, " ")
    .replace(/[*_~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function noteTitle(body: string): string {
  const line = body.split("\n").find((l) => l.trim().length > 0);
  if (!line) return "Untitled";
  const cleaned = stripMd(line).trim();
  return cleaned.slice(0, 80) || "Untitled";
}

export function noteSnippet(body: string, query = ""): string {
  const q = query.trim().toLowerCase();
  const plain = stripMd(body);
  if (q) {
    const idx = plain.toLowerCase().indexOf(q);
    if (idx >= 0) {
      const startRaw = Math.max(0, idx - 28);
      const word = startRaw > 0 ? plain.indexOf(" ", startRaw) : -1;
      const start = word !== -1 && word < idx ? word + 1 : startRaw;
      let excerpt = plain.slice(start, idx + q.length + 42).trim();
      if (start > 0) excerpt = `…${excerpt}`;
      if (idx + q.length + 42 < plain.length) excerpt = `${excerpt}…`;
      return excerpt;
    }
  }
  const title = noteTitle(body);
  const rest = plain.startsWith(title) ? plain.slice(title.length).trim() : plain;
  if (!rest) return "";
  return rest.length > 88 ? `${rest.slice(0, 88).trimEnd()}…` : rest;
}

export function wordCount(body: string): number {
  const text = body.trim();
  if (!text) return 0;
  return text.split(/\s+/).length;
}

export function filterNotes(notes: Note[], query: string): Note[] {
  const sorted = sortNotes(notes);
  const q = query.trim().toLowerCase();
  if (!q) return sorted;
  return sorted.filter((note) => {
    return noteTitle(note.body).toLowerCase().includes(q) || note.body.toLowerCase().includes(q);
  });
}

export function editedLabel(ts: number, now: number): string {
  if (now - ts < 45_000) return "Edited just now";
  return `Edited ${formatDistanceToNowStrict(ts, { addSuffix: true })}`;
}

export function shortTime(ts: number, now: number): string {
  if (now - ts < 45_000) return "Just now";
  return formatDistanceToNowStrict(ts, { addSuffix: true });
}

function parsePersisted(value: unknown): Persisted | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<Persisted>;
  if (raw.version !== 1 || !Array.isArray(raw.notes)) return null;
  const notes: Note[] = [];
  for (const item of raw.notes) {
    if (!item || typeof item !== "object") continue;
    const note = item as Partial<Note>;
    if (typeof note.id !== "string" || typeof note.body !== "string") continue;
    if (typeof note.createdAt !== "number" || typeof note.updatedAt !== "number") continue;
    notes.push({
      id: note.id,
      body: note.body,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
    });
  }
  const activeId = notes.some((note) => note.id === raw.activeId)
    ? (raw.activeId ?? null)
    : (notes[0]?.id ?? null);
  return {
    version: 1,
    notes,
    activeId,
    preview: Boolean(raw.preview),
    docked: raw.docked !== false,
  };
}

function seed(): Persisted {
  const now = Date.now();
  const hour = 60 * 60 * 1000;
  return {
    version: 1,
    preview: false,
    docked: true,
    activeId: "welcome",
    notes: [
      {
        id: "welcome",
        body: WELCOME,
        createdAt: now - 50 * hour,
        updatedAt: now - 2 * hour,
      },
      {
        id: "market",
        body: MARKET,
        createdAt: now - 30 * hour,
        updatedAt: now - 26 * hour,
      },
      {
        id: "half",
        body: HALF,
        createdAt: now - 80 * hour,
        updatedAt: now - 74 * hour,
      },
    ],
  };
}

export function notePreview(body: string): string {
  const plain = stripMd(body);
  const title = noteTitle(body);
  const rest = plain.toLowerCase().startsWith(title.toLowerCase())
    ? plain.slice(title.length).trim()
    : plain;
  return (rest || "").slice(0, 400);
}

export function readNotes(): Note[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    return parsePersisted(JSON.parse(raw))?.notes ?? [];
  } catch {
    return [];
  }
}

function noteForCard(notes: Note[], folioId: string | undefined): Note | undefined {
  if (!folioId) return undefined;
  return notes.find((note) => note.id === folioId);
}

export function attachLocalNotes(cards: { folioId?: string; title: string; note?: string }[]): typeof cards {
  const notes = readNotes();
  return cards.map((card) => {
    const found = noteForCard(notes, card.folioId);
    if (!found) return card;
    const preview = notePreview(found.body);
    const csv = card.note?.trim() ?? "";
    const note = preview.length >= csv.length ? preview || card.note : card.note;
    return { ...card, folioId: found.id, note };
  });
}

export function materializeLegacyNotes<T extends { folioId?: string; title: string; note?: string }>(
  cards: T[],
): T[] {
  const state = loadOrSeed();
  const notes = [...state.notes];
  const now = Date.now();
  let changed = false;
  const next = cards.map((card) => {
    const detail = card.note?.trim() ?? "";
    if (!detail) return card;
    const found = noteForCard(notes, card.folioId);
    if (found && (found.body.includes(detail) || notePreview(found.body).length >= detail.length)) {
      return found.id === card.folioId ? card : { ...card, folioId: found.id };
    }
    const id = found?.id ?? card.folioId ?? crypto.randomUUID();
    const body = `# ${card.title.trim() || "Untitled"}\n\n${detail}`;
    const at = notes.findIndex((note) => note.id === id);
    if (at >= 0) notes[at] = { ...notes[at]!, body, updatedAt: now };
    else notes.unshift({ id, body, createdAt: now, updatedAt: now });
    changed = true;
    return { ...card, folioId: id };
  });
  if (changed) savePersisted({ ...state, notes });
  return next;
}

export function blurbForCard(folioId: string | undefined, title: string, fallback?: string): string | undefined {
  const found = noteForCard(readNotes(), folioId);
  const preview = found ? notePreview(found.body) : "";
  return preview || fallback || undefined;
}

export function noteBodies(): Map<string, string> {
  const state = loadOrSeed();
  return new Map(state.notes.map((note) => [note.id, note.body]));
}

export function restoreNotes(pages: { id: string; body: string }[]) {
  const incoming = pages.filter((page) => page.id.trim() && page.body.trim());
  if (incoming.length === 0) return;
  const state = loadOrSeed();
  const notes = [...state.notes];
  const now = Date.now();
  for (const page of incoming) {
    const id = page.id.trim().slice(0, 80);
    const at = notes.findIndex((note) => note.id === id);
    if (at >= 0) {
      const current = notes[at]!;
      notes[at] = { ...current, body: page.body, updatedAt: now };
    } else {
      notes.unshift({ id, body: page.body, createdAt: now, updatedAt: now });
    }
  }
  savePersisted({ ...state, notes });
}

export function startBlankNote(): string {
  const state = loadOrSeed();
  const id = crypto.randomUUID();
  const stamp = Date.now();
  const note: Note = { id, body: "", createdAt: stamp, updatedAt: stamp };
  savePersisted({
    ...state,
    notes: [note, ...state.notes],
    activeId: id,
    preview: false,
  });
  return id;
}

export function focusOrCreateNote(existingId: string | undefined, title: string, detail?: string): string {
  const state = loadOrSeed();
  const existing = existingId ? state.notes.find((note) => note.id === existingId) : undefined;
  const detailText = detail?.trim() ?? "";
  const heading = title.trim() || "Untitled";
  if (existing) {
    const current = notePreview(existing.body);
    const missing = detailText.length > 0 && !existing.body.includes(detailText);
    const body =
      missing && current.length < detailText.length ? `# ${heading}\n\n${detailText}` : existing.body;
    const notes =
      body === existing.body
        ? state.notes
        : state.notes.map((note) =>
            note.id === existing.id ? { ...note, body, updatedAt: Date.now() } : note,
          );
    savePersisted({ ...state, notes, activeId: existing.id });
    return existing.id;
  }
  const id = crypto.randomUUID();
  const stamp = Date.now();
  const body = detailText ? `# ${heading}\n\n${detailText}` : `# ${heading}\n`;
  const note: Note = { id, body, createdAt: stamp, updatedAt: stamp };
  savePersisted({
    ...state,
    notes: [note, ...state.notes],
    activeId: id,
    preview: false,
  });
  return id;
}

export function loadOrSeed(): Persisted {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = parsePersisted(JSON.parse(raw));
      if (parsed) {
        let changed = false;
        const notes = parsed.notes.map((note) => {
          const body = repairMojibake(note.body);
          if (body === note.body) return note;
          changed = true;
          return { ...note, body };
        });
        const healed = changed ? { ...parsed, notes } : parsed;
        if (changed) localStorage.setItem(KEY, JSON.stringify(healed));
        return healed;
      }
    }
  } catch {
    /* replace corrupt storage with a fresh desk */
  }
  const fresh = seed();
  localStorage.setItem(KEY, JSON.stringify(fresh));
  return fresh;
}

export function savePersisted(state: Persisted) {
  localStorage.setItem(KEY, JSON.stringify(state));
}
