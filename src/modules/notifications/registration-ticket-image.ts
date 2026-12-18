import sharp from "sharp";
import {
  TICKET_LAYOUT,
  ticketArtworkBackground,
  TICKET_ARTWORK_HEIGHT,
  TICKET_ARTWORK_WIDTH,
} from "@/modules/registration/ticket-artwork";
import { ticketTextPaths } from "@/modules/registration/ticket-font";

export interface RegistrationTicketImageData {
  name: string;
  reference: string;
  eventTitle: string;
  eventDate: string;
  venue: string;
  qrPng: Uint8Array;
  confirmed: boolean;
}

export async function generateRegistrationTicketImage(data: RegistrationTicketImageData): Promise<Buffer> {
  const name = data.name.trim();
  const reference = data.reference.trim();
  const nameFontSize = Math.max(TICKET_LAYOUT.nameMinFontSize, Math.min(TICKET_LAYOUT.nameMaxFontSize, TICKET_LAYOUT.textMaxWidth / Math.max(name.length * 0.62, 1)));
  const referenceFontSize = Math.max(TICKET_LAYOUT.referenceMinFontSize, Math.min(TICKET_LAYOUT.referenceMaxFontSize, TICKET_LAYOUT.textMaxWidth / Math.max((reference.length + 4) * 0.62, 1)));
  const status = data.confirmed ? "CHECK-IN" : "CHECK-IN AFTER APPROVAL";
  const centerX = TICKET_ARTWORK_WIDTH / 2;
  const [nameText, referenceText, statusText] = await Promise.all([
    ticketTextPaths(name, {
      centerX, baseline: TICKET_LAYOUT.nameBaseline, fontSize: nameFontSize, fontWeight: 700, maxWidth: TICKET_LAYOUT.textMaxWidth,
    }),
    ticketTextPaths(`ID: ${reference}`, {
      centerX, baseline: TICKET_LAYOUT.referenceBaseline, fontSize: referenceFontSize, fontWeight: 600, maxWidth: TICKET_LAYOUT.textMaxWidth,
    }),
    ticketTextPaths(status, {
      centerX, baseline: TICKET_LAYOUT.checkInBaseline, fontSize: 12, fontWeight: 700, maxWidth: TICKET_LAYOUT.textMaxWidth,
    }),
  ]);
  const svg = Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${TICKET_ARTWORK_WIDTH}" height="${TICKET_ARTWORK_HEIGHT}">
      <g fill="#ffb42c">${nameText}</g>
      <g fill="#ffb42c">${referenceText}</g>
      <g fill="#a90018">${statusText}</g>
    </svg>
  `);
  const background = await ticketArtworkBackground();
  const qr = await sharp(Buffer.from(data.qrPng)).resize(TICKET_LAYOUT.qrSize, TICKET_LAYOUT.qrSize).png().toBuffer();

  return sharp(background)
    .composite([
      { input: svg },
      { input: qr, left: TICKET_LAYOUT.qrLeft, top: TICKET_LAYOUT.qrTop },
    ])
    .png({ compressionLevel: 9 })
    .toBuffer();
}
