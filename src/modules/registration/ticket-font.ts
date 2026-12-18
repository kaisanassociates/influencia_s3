import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { create, type Font } from "fontkit";

const TICKET_FONT_PATH = join(process.cwd(), "src", "modules", "registration", "fonts", "Outfit-latin.woff2");
let ticketFontPromise: Promise<Font> | undefined;

function loadTicketFont(): Promise<Font> {
  if (!ticketFontPromise) {
    ticketFontPromise = readFile(TICKET_FONT_PATH).then((fontData) => {
      const font = create(fontData);
      if (!("unitsPerEm" in font)) {
        throw new Error("Ticket font must be a single font file");
      }
      return font;
    });
  }
  return ticketFontPromise;
}

export interface TicketTextOptions {
  centerX: number;
  baseline: number;
  fontSize: number;
  fontWeight: number;
  maxWidth: number;
}

export async function ticketTextPaths(text: string, options: TicketTextOptions): Promise<string> {
  const font = (await loadTicketFont()).getVariation({ wght: options.fontWeight });
  const run = font.layout(text);
  if (run.advanceWidth <= 0) return "";

  const scale = Math.min(options.fontSize / font.unitsPerEm, options.maxWidth / run.advanceWidth);
  let cursorX = options.centerX - run.advanceWidth * scale / 2;
  return run.glyphs.map((glyph, index) => {
    const position = run.positions[index];
    const transform = `translate(${cursorX + position.xOffset * scale} ${options.baseline - position.yOffset * scale}) scale(${scale} ${-scale})`;
    cursorX += position.xAdvance * scale;
    return `<path d="${glyph.path.toSVG()}" transform="${transform}"/>`;
  }).join("");
}
