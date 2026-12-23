import { useEffect, useRef, useState, type ReactNode } from "react";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import * as Dialog from "@radix-ui/react-dialog";
import { PanelLeft, Plus, Search, Trash2, X } from "lucide-react";
import { PageEditor, type PageEditorHandle } from "@/folio/page-editor";
import {
  editedLabel,
  filterNotes,
  loadOrSeed,
  noteSnippet,
  noteTitle,
  savePersisted,
  shortTime,
  wordCount,
  type Note,
  type Persisted,
} from "@/folio/notes";
import { installKeyboardFrame } from "@/folio/keyboard";
import { repairMojibake } from "@/folio/mojibake";
import { cn } from "@/lib/utils";

function useMacShortcuts() {
  const [mac, setMac] = useState(false);
  useEffect(() => {
    setMac(/Mac|iPhone|iPad|iPod/.test(navigator.platform) || /Mac/.test(navigator.userAgent));
  }, []);
  return mac;
}

function Kbd({ children }: { children: string }) {
  return (
    <kbd className="rounded-sm border border-folio-line bg-folio px-1.5 py-0.5 font-sans text-xs font-medium text-folio-muted">
      {children}
    </kbd>
  );
}

function IconButton({
  label,
  pressed,
  disabled,
  onClick,
  children,
  controls,
  expanded,
}: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
  controls?: string;
  expanded?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      aria-controls={controls}
      aria-expanded={expanded}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "inline-flex size-11 shrink-0 items-center justify-center rounded-sm text-folio-muted",
        "transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
        "hover:bg-folio-elevated hover:text-folio-fg",
        "disabled:pointer-events-none disabled:opacity-40",
        pressed && "bg-folio-elevated text-folio-fg",
      )}
    >
      {children}
    </button>
  );
}

function Highlight({ text, query }: { text: string; query: string }) {
  const needle = query.trim();
  if (!needle) return <>{text}</>;
  const lower = text.toLowerCase();
  const q = needle.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let key = 0;
  while (cursor < text.length) {
    const at = lower.indexOf(q, cursor);
    if (at < 0) {
      parts.push(text.slice(cursor));
      break;
    }
    if (at > cursor) parts.push(text.slice(cursor, at));
    parts.push(
      <mark key={key} className="search-hit">
        {text.slice(at, at + needle.length)}
      </mark>,
    );
    key += 1;
    cursor = at + needle.length;
  }
  return <>{parts}</>;
}

function countLabel(shown: number, total: number, searching: boolean) {
  if (total === 0) return "No notes";
  if (!searching) return total === 1 ? "1 note" : `${total} notes`;
  if (shown === 0) return "No matches";
  return shown === 1 ? "1 match" : `${shown} matches`;
}

export function NotesApp({
  onSave,
  onClose,
  onDeleteNote,
  linkedNoteId,
}: {
  onSave?: (note: { id: string; title: string; body: string }) => void;
  onClose?: () => void;
  onDeleteNote?: (id: string) => void;
  linkedNoteId?: string;
}) {
  const mac = useMacShortcuts();
  const [state, setState] = useState<Persisted | null>(null);
  const [query, setQuery] = useState("");
  const [drawer, setDrawer] = useState(false);
  const [help, setHelp] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [mobile, setMobile] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const pageRef = useRef<PageEditorHandle | null>(null);
  const listFocus = useRef(false);
  const pendingFocus = useRef(false);
  const hydrated = useRef(false);
  const [searchTick, setSearchTick] = useState(0);

  useEffect(() => {
    const initial = loadOrSeed();
    hydrated.current = true;
    const notes = initial.notes.map((note) => {
      const body = repairMojibake(note.body);
      return body === note.body ? note : { ...note, body };
    });
    setState({ ...initial, notes });
  }, []);

  useEffect(() => {
    if (!hydrated.current || !state) return;
    savePersisted(state);
  }, [state]);

  useEffect(() => installKeyboardFrame(), []);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const apply = () => {
      setMobile(mq.matches);
      if (!mq.matches) setDrawer(false);
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  useEffect(() => {
    if (!searchTick) return;
    searchRef.current?.focus();
    searchRef.current?.select();
  }, [searchTick]);

  useEffect(() => {
    if (!pendingFocus.current || !state) return;
    pendingFocus.current = false;
    pageRef.current?.focus();
  }, [state]);

  useEffect(() => {
    if (!state?.activeId) return;
    const sidebarVisible = window.matchMedia("(max-width: 767px)").matches ? drawer : state.docked;
    if (!sidebarVisible) return;
    const el = document.getElementById(`note-${state.activeId}`);
    el?.scrollIntoView({ block: "nearest" });
    if (listFocus.current) el?.focus();
  }, [state?.activeId, state?.docked, drawer]);

  const notes = state?.notes ?? [];
  const visible = filterNotes(notes, query);
  const active = notes.find((note) => note.id === state?.activeId) ?? null;
  const words = active ? wordCount(active.body) : 0;
  const mod = mac ? "⌘" : "Ctrl";
  const alt = mac ? "⌥" : "Alt";
  const chord = (key: string) => (mac ? `${mod}${key}` : `${mod}+${key}`);

  function move(delta: number) {
    setState((current) => {
      if (!current) return current;
      const list = filterNotes(current.notes, query);
      if (list.length === 0) return current;
      const idx = list.findIndex((note) => note.id === current.activeId);
      const nextIndex =
        idx < 0 ? (delta > 0 ? 0 : list.length - 1) : (idx + delta + list.length) % list.length;
      return { ...current, activeId: list[nextIndex]?.id ?? current.activeId };
    });
  }

  function jump(end: boolean) {
    setState((current) => {
      if (!current) return current;
      const list = filterNotes(current.notes, query);
      if (list.length === 0) return current;
      const target = end ? list[list.length - 1] : list[0];
      return target ? { ...current, activeId: target.id } : current;
    });
  }

  function selectNote(id: string) {
    setState((current) => (current ? { ...current, activeId: id } : current));
    if (window.matchMedia("(max-width: 767px)").matches) setDrawer(false);
  }

  function createNote() {
    const id = crypto.randomUUID();
    const stamp = Date.now();
    pendingFocus.current = true;
    setQuery("");
    setDrawer(false);
    setState((current) => {
      if (!current) return current;
      const note: Note = { id, body: "", createdAt: stamp, updatedAt: stamp };
      return { ...current, notes: [note, ...current.notes], activeId: id, preview: false };
    });
  }

  function updateBody(body: string) {
    setNow(Date.now());
    setState((current) => {
      if (!current?.activeId) return current;
      const stamp = Date.now();
      return {
        ...current,
        notes: current.notes.map((note) =>
          note.id === current.activeId ? { ...note, body, updatedAt: stamp } : note,
        ),
      };
    });
  }

  function toggleSidebar() {
    if (onSave) return;
    if (window.matchMedia("(max-width: 767px)").matches) {
      setDrawer((open) => !open);
      return;
    }
    setState((current) => (current ? { ...current, docked: !current.docked } : current));
  }

  function focusSearch() {
    if (window.matchMedia("(max-width: 767px)").matches) setDrawer(true);
    else setState((current) => (current ? { ...current, docked: true } : current));
    setSearchTick((tick) => tick + 1);
  }

  function askDelete() {
    if (!state?.activeId) return;
    setPendingDelete(state.activeId);
  }

  function confirmDelete() {
    const id = pendingDelete;
    if (!id) return;
    setState((current) => {
      if (!current) return current;
      const ordered = filterNotes(current.notes, "");
      const idx = ordered.findIndex((note) => note.id === id);
      const remaining = current.notes.filter((note) => note.id !== id);
      const rest = filterNotes(remaining, "");
      const neighbor = rest[Math.min(Math.max(idx, 0), Math.max(rest.length - 1, 0))] ?? null;
      return {
        ...current,
        notes: remaining,
        activeId: current.activeId === id ? (neighbor?.id ?? null) : current.activeId,
      };
    });
    setPendingDelete(null);
    onDeleteNote?.(id);
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!state) return;
      const target = event.target as HTMLElement | null;
      const typing = !!target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
      const meta = event.metaKey || event.ctrlKey;

      if (pendingDelete || help) return;

      if (meta && event.key.toLowerCase() === "n") {
        event.preventDefault();
        createNote();
        return;
      }
      if (meta && event.key.toLowerCase() === "k") {
        event.preventDefault();
        focusSearch();
        return;
      }
      if (meta && event.key === "\\") {
        event.preventDefault();
        toggleSidebar();
        return;
      }
      if (meta && event.key === "Backspace") {
        event.preventDefault();
        askDelete();
        return;
      }
      if (event.key === "?" && !meta && !typing) {
        event.preventDefault();
        setHelp(true);
        return;
      }
      if (event.altKey && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        event.preventDefault();
        move(event.key === "ArrowDown" ? 1 : -1);
        return;
      }
      if (target === searchRef.current && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
        event.preventDefault();
        listFocus.current = false;
        move(event.key === "ArrowDown" ? 1 : -1);
        return;
      }
      if (target === searchRef.current && event.key === "Enter") {
        event.preventDefault();
        pageRef.current?.focus();
        if (window.matchMedia("(max-width: 767px)").matches) setDrawer(false);
        return;
      }
      if (event.key === "Escape") {
        if (target === searchRef.current && query) {
          event.preventDefault();
          setQuery("");
          return;
        }
        if (drawer) setDrawer(false);
      }
    }

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!state) return <BootScreen />;

  const sidebarOpen = onSave ? false : mobile ? drawer : state.docked;
  const deleteTarget = notes.find((note) => note.id === pendingDelete) ?? null;

  return (
    <div
      className="app-shell"
      data-dock={state.docked ? "open" : "closed"}
      data-drawer={drawer ? "open" : "closed"}
    >
      <button
        type="button"
        className="scrim md:hidden"
        data-open={drawer ? "true" : "false"}
        aria-label="Close notes"
        tabIndex={drawer ? 0 : -1}
        onClick={() => setDrawer(false)}
      />
      <aside id="notes-sidebar" aria-label="Notes" inert={!sidebarOpen ? true : undefined}>
        <div className="sidebar-inner">
          <div className="flex items-center justify-between px-4 pt-4 pb-3">
            <p className="text-sm font-semibold tracking-tight">Folio</p>
            <button
              type="button"
              className="inline-flex size-11 items-center justify-center rounded-sm text-folio-muted hover:bg-folio-elevated hover:text-folio-fg md:hidden"
              aria-label="Close notes"
              onClick={() => setDrawer(false)}
            >
              <X className="size-4" strokeWidth={1.75} />
            </button>
          </div>
          <div className="px-3">
            <div className="search-field relative rounded-sm border border-folio-line bg-folio">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-folio-faint"
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <input
                ref={searchRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search notes"
                aria-label="Search notes"
                role="combobox"
                aria-expanded="true"
                aria-controls="notes-list"
                aria-autocomplete="list"
                aria-activedescendant={active ? `note-${active.id}` : undefined}
                autoComplete="off"
                spellCheck={false}
                className="h-11 w-full bg-transparent pr-11 pl-10 text-base text-folio-fg placeholder:text-folio-faint"
              />
              {query ? (
                <button
                  type="button"
                  className="absolute top-0 right-0 inline-flex size-11 items-center justify-center text-folio-muted hover:text-folio-fg"
                  aria-label="Clear search"
                  onClick={() => {
                    setQuery("");
                    searchRef.current?.focus();
                  }}
                >
                  <X className="size-4" strokeWidth={1.75} />
                </button>
              ) : (
                <span className="pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 text-xs text-folio-faint md:block">
                  {chord("K")}
                </span>
              )}
            </div>
          </div>
          <p className="px-4 pt-3 pb-1 text-xs text-folio-faint tabular-nums" aria-live="polite">
            {countLabel(visible.length, notes.length, query.trim().length > 0)}
          </p>
          <div
            id="notes-list"
            role="listbox"
            aria-label="Note list"
            className="min-h-0 flex-1 overflow-y-auto px-2 pb-2"
            onKeyDown={(event) => {
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                listFocus.current = true;
                move(event.key === "ArrowDown" ? 1 : -1);
              } else if (event.key === "Home" || event.key === "End") {
                event.preventDefault();
                listFocus.current = true;
                jump(event.key === "End");
              } else if (event.key === "Enter") {
                event.preventDefault();
                pageRef.current?.focus();
                if (mobile) setDrawer(false);
              } else if (event.key === "Delete" || event.key === "Backspace") {
                event.preventDefault();
                askDelete();
              }
            }}
          >
            {visible.length === 0 ? (
              <p className="px-2 py-6 text-sm text-pretty text-folio-muted">
                {notes.length === 0 ? "Your desk is empty." : `No notes contain “${query.trim()}”.`}
              </p>
            ) : (
              visible.map((note) => {
                const selected = note.id === state.activeId;
                const title = noteTitle(note.body);
                const snippet = noteSnippet(note.body, query);
                return (
                  <button
                    key={note.id}
                    id={`note-${note.id}`}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    tabIndex={selected ? 0 : -1}
                    onFocus={() => {
                      listFocus.current = true;
                    }}
                    onBlur={() => {
                      listFocus.current = false;
                    }}
                    onClick={() => selectNote(note.id)}
                    className={cn(
                      "relative mb-1 flex w-full flex-col gap-1 rounded-md px-3 py-3 text-left",
                      "transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]",
                      selected ? "bg-folio-elevated" : "hover:bg-folio-elevated/70",
                    )}
                  >
                    {selected ? (
                      <span className="absolute top-3 bottom-3 left-1 w-0.5 rounded-full bg-folio-fg" aria-hidden="true" />
                    ) : null}
                    <span className="truncate pl-2 text-sm font-medium text-folio-fg">
                      <Highlight text={title} query={query} />
                    </span>
                    {snippet ? (
                      <span className="truncate pl-2 text-sm text-folio-muted">
                        <Highlight text={snippet} query={query} />
                      </span>
                    ) : null}
                    <time
                      className="pl-2 text-xs text-folio-faint tabular-nums"
                      dateTime={new Date(note.updatedAt).toISOString()}
                      title={new Date(note.updatedAt).toLocaleString()}
                    >
                      {shortTime(note.updatedAt, now)}
                    </time>
                  </button>
                );
              })
            )}
          </div>
          <div className="border-t border-folio-line p-3">
            <button
              type="button"
              onClick={createNote}
              className="flex h-11 w-full items-center justify-between rounded-md bg-folio-fg px-3 text-sm font-medium text-folio transition-opacity duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:opacity-90"
            >
              <span className="inline-flex items-center gap-2">
                <Plus className="size-4" strokeWidth={1.75} />
                New note
              </span>
              <kbd className="hidden font-sans text-xs font-medium text-folio/70 md:inline">{chord("N")}</kbd>
            </button>
            <button
              type="button"
              onClick={() => setHelp(true)}
              className="mt-1 flex h-11 w-full items-center justify-center rounded-sm text-sm text-folio-muted transition-colors duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:text-folio-fg"
            >
              Keyboard shortcuts
            </button>
          </div>
        </div>
      </aside>

      <main className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="safe-header flex h-14 shrink-0 items-center gap-1 border-b border-folio-line px-2 md:px-3">
          {onSave ? null : (
          <IconButton
            label={sidebarOpen ? "Hide notes" : "Show notes"}
            onClick={toggleSidebar}
            controls="notes-sidebar"
            expanded={sidebarOpen}
          >
            <PanelLeft className="size-4" strokeWidth={1.75} />
          </IconButton>
          )}
          <p className="min-w-0 flex-1 truncate px-1 text-sm font-medium md:hidden">
            {active ? noteTitle(active.body) : "Folio"}
          </p>
          <div className="hidden flex-1 md:block" />
          {onSave ? (
            <button
              type="button"
              disabled={!active?.body.trim()}
              onClick={() => {
                if (!active?.body.trim()) return;
                onSave({ id: active.id, title: noteTitle(active.body), body: noteSnippet(active.body) });
              }}
              className="inline-flex h-9 shrink-0 items-center rounded-md bg-folio-fg px-3 text-sm font-medium text-folio disabled:opacity-40"
            >
              Save
            </button>
          ) : null}
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-9 shrink-0 items-center rounded-md px-2 text-sm text-folio-muted"
            >
              Keel
            </button>
          ) : null}
          <IconButton label="Delete note" disabled={!active} onClick={askDelete}>
            <Trash2 className="size-4" strokeWidth={1.75} />
          </IconButton>
        </header>

        {active ? (
          <>
            <div className="note-scroll min-h-0 flex-1 overflow-y-auto">
              <PageEditor key={active.id} noteId={active.id} value={active.body} editorRef={pageRef} onChange={updateBody} />
            </div>
            <footer className="note-footer safe-footer flex shrink-0 items-center justify-between gap-3 border-t border-folio-line px-4 py-3 text-xs text-folio-faint tabular-nums md:px-5">
              <time dateTime={new Date(active.updatedAt).toISOString()}>{editedLabel(active.updatedAt, now)}</time>
              <span>{words === 1 ? "1 word" : `${words} words`}</span>
            </footer>
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
            <p className="font-serif text-3xl font-medium tracking-tight text-balance">No notes yet</p>
            <p className="mt-3 max-w-xs text-sm text-pretty text-folio-muted">
              Start one. It stays on this device, even after you close the tab.
            </p>
            <button
              type="button"
              onClick={createNote}
              className="mt-6 inline-flex h-11 items-center gap-2 rounded-md bg-folio-fg px-4 text-sm font-medium text-folio transition-opacity duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:opacity-90"
            >
              <Plus className="size-4" strokeWidth={1.75} />
              New note
            </button>
          </div>
        )}
      </main>

      <HelpDialog open={help} onOpenChange={setHelp} mod={mod} alt={alt} />
      <DeleteDialog
        note={deleteTarget}
        card={Boolean(linkedNoteId) && pendingDelete === linkedNoteId}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        onConfirm={confirmDelete}
      />
    </div>
  );
}

function HelpDialog({
  open,
  onOpenChange,
  mod,
  alt,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mod: string;
  alt: string;
}) {
  const macKeys = mod === "⌘";
  const combo = (key: string) => (macKeys ? `${mod}${key}` : `${mod}+${key}`);
  const rows = [
    ["New note", combo("N")],
    ["Search", combo("K")],
    ["Commands", "/"],
    ["New block", "Enter"],
    ["Show or hide the list", combo("\\")],
    ["Next note", `${alt}↓`],
    ["Previous note", `${alt}↑`],
    ["Delete note", combo("⌫")],
    ["This list", "?"],
  ];

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="modal-overlay" />
        <Dialog.Content className="modal-card" aria-describedby="shortcut-hint">
          <Dialog.Title className="font-serif text-2xl font-medium tracking-tight">Shortcuts</Dialog.Title>
          <Dialog.Description id="shortcut-hint" className="mt-2 text-sm text-pretty text-folio-muted">
            These work while you are writing. Type / on an empty line for a heading, list, or table. Escape clears the search.
          </Dialog.Description>
          <ul className="mt-4 flex flex-col">
            {rows.map(([label, keys]) => (
              <li key={label} className="flex items-center justify-between gap-4 border-t border-folio-line py-3 text-sm">
                <span>{label}</span>
                <Kbd>{keys ?? ""}</Kbd>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex justify-end">
            <Dialog.Close className="inline-flex h-11 items-center rounded-sm bg-folio-fg px-4 text-sm font-medium text-folio">
              Close
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function DeleteDialog({
  note,
  card,
  onOpenChange,
  onConfirm,
}: {
  note: Note | null;
  card?: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog.Root open={note !== null} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="modal-overlay" />
        <AlertDialog.Content className="modal-card">
          <AlertDialog.Title className="font-serif text-2xl font-medium tracking-tight">
            {card ? "Delete this card?" : "Delete this note?"}
          </AlertDialog.Title>
          <AlertDialog.Description className="mt-2 text-sm text-pretty text-folio-muted">
            “{note ? noteTitle(note.body) : "This note"}” will be removed. This cannot be undone.
          </AlertDialog.Description>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Cancel className="inline-flex h-11 items-center rounded-sm border border-folio-line px-4 text-sm font-medium text-folio-fg">
              Keep
            </AlertDialog.Cancel>
            <AlertDialog.Action
              className="inline-flex h-11 items-center rounded-sm bg-folio-danger px-4 text-sm font-medium text-folio-danger-fg"
              onClick={onConfirm}
            >
              Delete
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

function BootScreen() {
  return (
    <div className="app-shell" data-dock="open" data-drawer="closed">
      <aside aria-hidden="true">
        <div className="sidebar-inner px-4 pt-4">
          <p className="text-sm font-semibold tracking-tight">Folio</p>
        </div>
      </aside>
      <main className="flex min-w-0 flex-1 flex-col">
        <header className="safe-header flex items-center border-b border-folio-line px-5">
          <p className="text-sm font-semibold tracking-tight">Folio</p>
        </header>
        <div className="mx-auto w-full max-w-prose px-5 py-12">
          <h1 className="font-serif text-3xl font-medium tracking-tight">Welcome to Folio</h1>
          <p className="mt-3 text-base text-folio-muted">Loading your notes…</p>
        </div>
      </main>
    </div>
  );
}
