import { readFile } from "node:fs/promises";
import sharp from "sharp";

export const TICKET_ARTWORK_WIDTH = 1063;
export const TICKET_ARTWORK_HEIGHT = 1417;

const PLACEHOLDER_AREA = { left: 438, top: 1004, right: 622, bottom: 1095 };
let artworkCache: Promise<{ png: Buffer; jpeg: Buffer }> | undefined;

async function loadTicketArtwork(): Promise<{ png: Buffer; jpeg: Buffer }> {
  const file = new URL("./influencia-edition3-epass-template.jpeg", import.meta.url);
  const { data, info } = await sharp(await readFile(file)).raw().toBuffer({ resolveWithObject: true });

  for (let y = PLACEHOLDER_AREA.top; y < PLACEHOLDER_AREA.bottom; y++) {
    const leftIndex = (y * info.width + PLACEHOLDER_AREA.left - 1) * info.channels;
    const rightIndex = (y * info.width + PLACEHOLDER_AREA.right) * info.channels;
    for (let x = PLACEHOLDER_AREA.left; x < PLACEHOLDER_AREA.right; x++) {
      const ratio = (x - PLACEHOLDER_AREA.left + 1) / (PLACEHOLDER_AREA.right - PLACEHOLDER_AREA.left + 1);
      const index = (y * info.width + x) * info.channels;
      for (let channel = 0; channel < 3; channel++) {
        const a = data[leftIndex + channel], b = data[rightIndex + channel];
        data[index + channel] = Math.round(a + (b - a) * ratio);
      }
    }
  }

  const accent = Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${TICKET_ARTWORK_WIDTH}" height="${TICKET_ARTWORK_HEIGHT}">
      <path d="M 585 1004 C 571 1025 558 1046 549 1065 C 538 1092 535 1125 538 1167" fill="none" stroke="#ec8c92" stroke-opacity=".82" stroke-width="3"/>
    </svg>
  `);
  const image = sharp(data, { raw: info }).composite([{ input: accent }]);
  const [png, jpeg] = await Promise.all([
    image.clone().png().toBuffer(),
    image.clone().jpeg({ quality: 90 }).toBuffer(),
  ]);
  return { png, jpeg };
}

async function ticketArtwork() {
  artworkCache ??= loadTicketArtwork();
  return artworkCache;
}

export async function ticketArtworkBackground(): Promise<Buffer> {
  return (await ticketArtwork()).png;
}

export async function ticketArtworkBackgroundJpeg(): Promise<Buffer> {
  return (await ticketArtwork()).jpeg;
}

export function escapeSvgText(value: string): string {
  return value.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&apos;",
  })[character]!);
}
