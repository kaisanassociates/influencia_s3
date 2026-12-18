import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { ticketTextPaths } from "./ticket-font";

export const TICKET_ARTWORK_WIDTH = 1063;
export const TICKET_ARTWORK_HEIGHT = 1417;

export const TICKET_LAYOUT = {
  qrSize: 156,
  qrLeft: Math.floor(TICKET_ARTWORK_WIDTH / 2 - 156 / 2),
  qrTop: 921,
  nameBaseline: 1108,
  referenceBaseline: 1144,
  checkInBaseline: 1356,
  textMaxWidth: 470,
  nameMinFontSize: 18,
  nameMaxFontSize: 42,
  referenceMinFontSize: 15,
  referenceMaxFontSize: 34,
} as const;

const PLACEHOLDER_AREA = { left: 438, top: 1004, right: 622, bottom: 1095 };
const PRINTED_WHITE_TEXT_AREAS = [
  { left: 230, top: 748, right: 810, bottom: 856 },
  { left: 295, top: 906, right: 767, bottom: 946 },
];
const DELEGATE_TEXT_AREA = { left: 150, top: 1247, right: 913, bottom: 1331, shiftUp: 20 };
let artworkCache: Promise<{ png: Buffer; jpeg: Buffer }> | undefined;

function nearPrintedWhiteText(source: Buffer, x: number, y: number, info: { width: number; channels: number }): boolean {
  const index = (y * info.width + x) * info.channels;
  return source[index] > 215 && source[index + 1] > 180 && source[index + 2] > 160;
}

function retouchPrintedWhiteText(data: Buffer, source: Buffer, info: { width: number; channels: number }, area: typeof PRINTED_WHITE_TEXT_AREAS[number]): void {
  const width = area.right - area.left;
  const height = area.bottom - area.top;
  const mask = new Uint8Array(width * height);
  for (let y = area.top; y < area.bottom; y++) {
    for (let x = area.left; x < area.right; x++) {
      if (!nearPrintedWhiteText(source, x, y, info)) continue;
      for (let maskY = Math.max(area.top, y - 3); maskY <= Math.min(area.bottom - 1, y + 3); maskY++) {
        for (let maskX = Math.max(area.left, x - 4); maskX <= Math.min(area.right - 1, x + 4); maskX++) {
          mask[(maskY - area.top) * width + maskX - area.left] = 1;
        }
      }
    }
  }

  const nearest = new Int32Array(mask.length).fill(-1);
  const queue = new Int32Array(mask.length);
  let queueEnd = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === 0) {
      nearest[i] = i;
      queue[queueEnd++] = i;
    }
  }
  let queueStart = 0;
  while (queueStart < queueEnd) {
    const index = queue[queueStart++];
    const x = index % width;
    const y = Math.floor(index / width);
    const neighbors = [x > 0 ? index - 1 : -1, x + 1 < width ? index + 1 : -1, y > 0 ? index - width : -1, y + 1 < height ? index + width : -1];
    for (const neighbor of neighbors) {
      if (neighbor >= 0 && nearest[neighbor] === -1) {
        nearest[neighbor] = nearest[index];
        queue[queueEnd++] = neighbor;
      }
    }
  }

  let current = Buffer.from(data);
  let next = Buffer.from(data);
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === 0) continue;
    const x = area.left + i % width;
    const y = area.top + Math.floor(i / width);
    const sourceIndex = (y * info.width + x) * info.channels;
    const nearestIndex = (area.top + Math.floor(nearest[i] / width)) * info.width + area.left + nearest[i] % width;
    for (let channel = 0; channel < 3; channel++) {
      current[sourceIndex + channel] = source[nearestIndex * info.channels + channel];
    }
  }

  for (let iteration = 0; iteration < 60; iteration++) {
    for (let i = 0; i < mask.length; i++) {
      if (mask[i] === 0) continue;
      const x = i % width;
      const y = Math.floor(i / width);
      const index = ((area.top + y) * info.width + area.left + x) * info.channels;
      const neighbors = [x > 0 ? i - 1 : -1, x + 1 < width ? i + 1 : -1, y > 0 ? i - width : -1, y + 1 < height ? i + width : -1];
      for (let channel = 0; channel < 3; channel++) {
        let total = 0;
        for (const neighbor of neighbors) {
          if (neighbor < 0) {
            const outsideX = x === 0 ? area.left - 1 : x + 1 === width ? area.right : area.left + x;
            const outsideY = y === 0 ? area.top - 1 : y + 1 === height ? area.bottom : area.top + y;
            total += source[(outsideY * info.width + outsideX) * info.channels + channel];
          } else if (mask[neighbor] === 1) {
            total += current[((area.top + Math.floor(neighbor / width)) * info.width + area.left + neighbor % width) * info.channels + channel];
          } else {
            total += source[((area.top + Math.floor(neighbor / width)) * info.width + area.left + neighbor % width) * info.channels + channel];
          }
        }
        next[index + channel] = Math.round(total / neighbors.length);
      }
    }
    [current, next] = [next, current];
  }

  for (let i = 0; i < mask.length; i++) {
    if (mask[i] === 0) continue;
    const x = area.left + i % width;
    const y = area.top + Math.floor(i / width);
    const index = (y * info.width + x) * info.channels;
    for (let channel = 0; channel < 3; channel++) data[index + channel] = current[index + channel];
  }
}

async function loadTicketArtwork(): Promise<{ png: Buffer; jpeg: Buffer }> {
  const file = join(process.cwd(), "src", "modules", "registration", "influencia-edition3-epass-template.jpeg");
  const { data, info } = await sharp(await readFile(file)).raw().toBuffer({ resolveWithObject: true });
  const source = Buffer.from(data);

  for (const area of PRINTED_WHITE_TEXT_AREAS) {
    retouchPrintedWhiteText(data, source, info, area);
  }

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

  for (let y = DELEGATE_TEXT_AREA.top - DELEGATE_TEXT_AREA.shiftUp; y < DELEGATE_TEXT_AREA.bottom; y++) {
    const sourceIndex = (y * info.width + DELEGATE_TEXT_AREA.left - 1) * info.channels;
    for (let x = DELEGATE_TEXT_AREA.left; x < DELEGATE_TEXT_AREA.right; x++) {
      const index = (y * info.width + x) * info.channels;
      for (let channel = 0; channel < 3; channel++) data[index + channel] = source[sourceIndex + channel];
    }
  }
  for (let sourceY = DELEGATE_TEXT_AREA.top; sourceY < DELEGATE_TEXT_AREA.bottom; sourceY++) {
    const sourceIndex = (sourceY * info.width + DELEGATE_TEXT_AREA.left) * info.channels;
    const destinationIndex = ((sourceY - DELEGATE_TEXT_AREA.shiftUp) * info.width + DELEGATE_TEXT_AREA.left) * info.channels;
    source.copy(
      data,
      destinationIndex,
      sourceIndex,
      sourceIndex + (DELEGATE_TEXT_AREA.right - DELEGATE_TEXT_AREA.left) * info.channels,
    );
  }

  const [hoursText, workshopText, dateText] = await Promise.all([
    ticketTextPaths("7 Hours Programming", {
      centerX: 531.5, baseline: 760, fontSize: 44, fontWeight: 400, maxWidth: TICKET_LAYOUT.textMaxWidth,
    }),
    ticketTextPaths("Leadership Workshop", {
      centerX: 531.5, baseline: 817, fontSize: 48, fontWeight: 400, maxWidth: TICKET_LAYOUT.textMaxWidth,
    }),
    ticketTextPaths("19 December 2026", {
      centerX: 531.5, baseline: 911, fontSize: 42, fontWeight: 300, maxWidth: TICKET_LAYOUT.textMaxWidth,
    }),
  ]);
  const overlay = Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${TICKET_ARTWORK_WIDTH}" height="${TICKET_ARTWORK_HEIGHT}">
      <path d="M 585 1004 C 571 1025 558 1046 549 1065 C 538 1092 535 1125 538 1167" fill="none" stroke="#ec8c92" stroke-opacity=".82" stroke-width="3"/>
      <g fill="#f5f5f5">${hoursText}</g>
      <g fill="#f5f5f5">${workshopText}</g>
      <g fill="#f5f5f5">${dateText}</g>
    </svg>
  `);
  const image = sharp(data, { raw: info }).composite([{ input: overlay }]);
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
