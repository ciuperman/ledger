import { createFileRoute } from "@tanstack/react-router";

const MAX_IMAGE_CHARS = 500_000;
const MAX_TEXT_CHARS = 12_000;

function normalizeAmount(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0 && value < 1_000_000_000) {
    return Math.round(value * 100) / 100;
  }
  if (typeof value !== "string") return undefined;
  let s = value.trim().replace(/\s/g, "");
  if (s.includes(",") && s.includes(".")) {
    if (s.lastIndexOf(",") > s.lastIndexOf(".")) s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
  } else if (s.includes(",")) {
    s = s.replace(",", ".");
  }
  const n = Number(s.replace(/[^\d.-]/g, ""));
  if (!Number.isFinite(n) || n <= 0 || n >= 1_000_000_000) return undefined;
  return Math.round(n * 100) / 100;
}

function normalizeDate(value: unknown, today = new Date()): string | undefined {
  if (typeof value !== "string") return undefined;
  let iso: string | undefined;
  const full = value.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (full) iso = calendarDate(Number(full[1]), Number(full[2]), Number(full[3]));
  if (!iso) {
    const dmy = value.match(/(\d{1,2})[./](\d{1,2})[./](\d{2,4})/);
    if (dmy) {
      let year = Number(dmy[3]);
      if (year < 100) year += 2000;
      iso = calendarDate(year, Number(dmy[2]), Number(dmy[1]));
    }
  }
  return iso ? thisYearIfMisread(iso, today) : undefined;
}

function calendarDate(year: number, month: number, day: number): string | undefined {
  if (month < 1 || month > 12 || day < 1 || day > 31) return undefined;
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return undefined;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function thisYearIfMisread(iso: string, today: Date): string {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return iso;
  const year = Number(match[1]);
  const current = today.getFullYear();
  if (year !== current - 1) return iso;
  const shifted = `${current}-${match[2]}-${match[3]}`;
  const shiftedTime = new Date(`${shifted}T12:00:00`).getTime();
  const endToday = new Date(current, today.getMonth(), today.getDate(), 23, 59, 59).getTime();
  return shiftedTime <= endToday ? shifted : iso;
}

function clip(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.replace(/\s+/g, " ").trim().slice(0, max);
  return text || undefined;
}

function readItems(value: unknown): { name: string; quantity?: number; unit?: number; price?: number }[] {
  if (!Array.isArray(value)) return [];
  const items: { name: string; quantity?: number; unit?: number; price?: number }[] = [];
  for (const row of value) {
    let name: string | undefined;
    let quantity: number | undefined;
    let unit: number | undefined;
    let price: number | undefined;
    if (Array.isArray(row)) {
      name = clip(row[0], 80);
      quantity = normalizeAmount(row[1]);
      unit = normalizeAmount(row[2]);
      price = normalizeAmount(row[3]);
    } else if (row && typeof row === "object") {
      const record = row as Record<string, unknown>;
      name = clip(record.name ?? record.n, 80);
      quantity = normalizeAmount(record.quantity ?? record.qty ?? record.q);
      unit = normalizeAmount(record.unit ?? record.unitPrice ?? record.pret ?? record.u);
      price = normalizeAmount(record.price ?? record.total ?? record.value ?? record.p);
    }
    if (!name) continue;
    items.push({
      name,
      quantity: quantity && quantity <= 1_000_000 ? quantity : undefined,
      unit,
      price: price ?? unit,
    });
    if (items.length >= 80) break;
  }
  return items;
}

function parseModelJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = (fenced?.[1] ?? trimmed).trim();
  try {
    return JSON.parse(body);
  } catch {
    const start = body.indexOf("{");
    if (start < 0) throw new Error("bad json");
    let slice = body.slice(start).replace(/,\s*[^,\]\}]*$/, "");
    const quotes = slice.match(/(?<!\\)"/g)?.length ?? 0;
    if (quotes % 2 === 1) slice += '"';
    const openSq = (slice.match(/\[/g)?.length ?? 0) - (slice.match(/\]/g)?.length ?? 0);
    const openBr = (slice.match(/\{/g)?.length ?? 0) - (slice.match(/\}/g)?.length ?? 0);
    slice += "]".repeat(Math.max(0, openSq)) + "}".repeat(Math.max(0, openBr));
    return JSON.parse(slice);
  }
}

const ORDER_RULES =
  "This may be a paper receipt, part of a long receipt, or an online order. Read every product line you can see, not only the total. Use the amount actually paid (TOTAL / TOTAL DE PLATA) only when that grand total is visible; if this image is only the top or middle and has no grand total, set amount to 0. Dates may be YYYY-MM-DD or DD.MM.YYYY. Amounts may use a comma decimal. Payee is the shop. Category is 1-2 words. Note stays empty. Each item is [name, quantity, unitPrice, lineTotal]. Name is the printed product, short. Quantity is CANT / BUC, or the weight (5 for 5KG), otherwise 1. unitPrice is PRET. lineTotal is VALOARE. If only one amount is printed, repeat it. Skip tax, discount summary, subtotal, and the grand total from the item list. Include every product line, up to 80. No prose.";

async function completeOrder(
  key: string,
  model: string,
  categories: string[],
  userContent: unknown,
  signal: AbortSignal,
): Promise<Response> {
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const known = categories.length
    ? `Reuse one of these categories when it fits: ${categories.join(", ")}.`
    : "Otherwise invent a short 1-2 word category.";
  return fetch("https://api.x.ai/v1/chat/completions", {
    method: "POST",
    signal,
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [
        {
          role: "system",
          content: `${ORDER_RULES} Today is ${todayIso}. The current year is ${today.getFullYear()}. Use ${today.getFullYear()} unless the receipt clearly prints another year. A 2-digit year 26 means ${today.getFullYear()}. ${known} Reply with only this JSON shape: {"amount": number, "date": "YYYY-MM-DD", "payee": string, "category": string, "note": "", "items": [["name", quantity, unitPrice, lineTotal]]}.`,
        },
        { role: "user", content: userContent },
      ],
      response_format: { type: "json_object" },
      max_tokens: 4000,
    }),
  });
}

export const Route = createFileRoute("/api/scan-receipt")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { assertSameSiteRequest } = await import("@/lib/auth/isolation.server");
        try {
          assertSameSiteRequest();
        } catch {
          return new Response("Unauthorized", { status: 401 });
        }
        const key = process.env.XAI_API_KEY;
        if (!key) return new Response("Receipt scan is unavailable.", { status: 503 });

        const body = await request.json().catch(() => null);
        const image = typeof body?.image === "string" ? body.image : "";
        const orderText = typeof body?.text === "string" ? body.text.trim() : "";
        const categories = Array.isArray(body?.categories)
          ? body.categories
              .filter((name: unknown): name is string => typeof name === "string")
              .map((name: string) => name.slice(0, 40))
              .slice(0, 40)
          : [];
        if (!image && orderText.length < 8) {
          return new Response("Photo or order text required.", { status: 400 });
        }
        if (image && !image.startsWith("data:image/")) {
          return new Response("Photo required.", { status: 400 });
        }
        if (image.length > MAX_IMAGE_CHARS || orderText.length > MAX_TEXT_CHARS) {
          return new Response("That photo is too large. Crop closer to the total.", { status: 413 });
        }

        const userContent = image
          ? [
              { type: "text", text: "Extract the receipt or online order." },
              { type: "image_url", image_url: { url: image, detail: "high" } },
            ]
          : `Extract this online order confirmation:\n${orderText.slice(0, MAX_TEXT_CHARS)}`;

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 50_000);
        try {
          let res = await completeOrder(key, "grok-4.5", categories, userContent, controller.signal);
          if (res.status === 429 || res.status === 404) {
            res = await completeOrder(key, "grok-4", categories, userContent, controller.signal);
          }
          if (res.status === 429 || res.status === 503) {
            return new Response("Scanner is busy. Try again in a minute.", { status: 503 });
          }
          if (!res.ok) return new Response("Could not read that order.", { status: 502 });

          const data = await res.json().catch(() => null);
          const text = data?.choices?.[0]?.message?.content ?? "";
          let raw: unknown;
          try {
            raw = parseModelJson(typeof text === "string" ? text : "{}");
          } catch {
            return new Response("Could not read that order.", { status: 422 });
          }
          const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
          const items = readItems(row.items ?? row.products ?? row.lines);
          const note = clip(row.note, 4000);
          const stuffed =
            note &&
            items.length >= 2 &&
            items.filter((item) => note.toLowerCase().includes(item.name.toLowerCase())).length >=
              Math.min(3, items.length);
          const parsed = {
            amount: normalizeAmount(row.amount ?? row.total),
            date: normalizeDate(row.date),
            payee: clip(row.payee ?? row.merchant ?? row.vendor, 80),
            category: clip(row.category, 40),
            note: stuffed ? undefined : note,
            items,
          };
          if (!parsed.amount && parsed.items.length === 0) {
            return new Response("Couldn't read the total. Crop the bottom of the receipt.", { status: 422 });
          }
          return Response.json(parsed);
        } catch (err) {
          const timedOut = err instanceof Error && err.name === "AbortError";
          return new Response(
            timedOut
              ? "That receipt has many lines and the scan timed out. Try once more."
              : "Scanner is busy. Try again in a minute.",
            { status: 503 },
          );
        } finally {
          clearTimeout(timer);
        }
      },
    },
  },
});
