// Clipboard HTML from some apps is UTF-8 read as Windows-1252:
// "să" arrives as "sÄƒ", "mănânce" as "mÄƒnÃ¢nce".
const CP1252 = new Map<number, number>([
  [0x20ac, 0x80],
  [0x201a, 0x82],
  [0x0192, 0x83],
  [0x201e, 0x84],
  [0x2026, 0x85],
  [0x2020, 0x86],
  [0x2021, 0x87],
  [0x02c6, 0x88],
  [0x2030, 0x89],
  [0x0160, 0x8a],
  [0x2039, 0x8b],
  [0x0152, 0x8c],
  [0x017d, 0x8e],
  [0x2018, 0x91],
  [0x2019, 0x92],
  [0x201c, 0x93],
  [0x201d, 0x94],
  [0x2022, 0x95],
  [0x2013, 0x96],
  [0x2014, 0x97],
  [0x02dc, 0x98],
  [0x2122, 0x99],
  [0x0161, 0x9a],
  [0x203a, 0x9b],
  [0x0153, 0x9c],
  [0x017e, 0x9e],
  [0x0178, 0x9f],
]);

function byteOf(code: number): number | null {
  if (code < 0x80) return code;
  if (code <= 0x9f) return code;
  if (code >= 0xa0 && code <= 0xff) return code;
  return CP1252.get(code) ?? null;
}

export function repairMojibake(text: string): string {
  if (!text) return text;
  const chars = [...text];
  let out = "";
  let i = 0;
  while (i < chars.length) {
    const lead = byteOf(chars[i]?.codePointAt(0) ?? 0);
    if (lead == null || lead < 0xc2 || lead > 0xf4) {
      out += chars[i] ?? "";
      i += 1;
      continue;
    }
    const bytes = [lead];
    let j = i + 1;
    let fixed: string | null = null;
    let end = i + 1;
    while (j < chars.length && bytes.length < 8) {
      const next = byteOf(chars[j]?.codePointAt(0) ?? -1);
      if (next == null) break;
      bytes.push(next);
      j += 1;
      try {
        const decoded = new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
        if ([...decoded].length < bytes.length) {
          fixed = decoded;
          end = j;
          break;
        }
      } catch {
        /* keep reading a longer sequence */
      }
    }
    if (fixed != null) {
      out += fixed;
      i = end;
    } else {
      out += chars[i] ?? "";
      i += 1;
    }
  }
  return out;
}
