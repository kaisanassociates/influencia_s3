import sharp from "sharp";
import {
  escapeSvgText,
  TICKET_FONT_FAMILY,
  TICKET_LAYOUT,
  ticketArtworkBackground,
  TICKET_ARTWORK_HEIGHT,
  TICKET_ARTWORK_WIDTH,
} from "@/modules/registration/ticket-artwork";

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
  const name = escapeSvgText(data.name.trim());
  const reference = escapeSvgText(data.reference.trim());
  const nameFontSize = Math.max(TICKET_LAYOUT.nameMinFontSize, Math.min(TICKET_LAYOUT.nameMaxFontSize, TICKET_LAYOUT.textMaxWidth / Math.max(name.length * 0.62, 1)));
  const referenceFontSize = Math.max(TICKET_LAYOUT.referenceMinFontSize, Math.min(TICKET_LAYOUT.referenceMaxFontSize, TICKET_LAYOUT.textMaxWidth / Math.max((reference.length + 4) * 0.62, 1)));
  const status = data.confirmed ? "CHECK-IN" : "CHECK-IN AFTER APPROVAL";
  const centerX = TICKET_ARTWORK_WIDTH / 2;
  const svg = Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${TICKET_ARTWORK_WIDTH}" height="${TICKET_ARTWORK_HEIGHT}">
      <text x="${centerX}" y="${TICKET_LAYOUT.nameBaseline}" text-anchor="middle" fill="#ffb42c" font-family="${TICKET_FONT_FAMILY}" font-size="${nameFontSize}" font-weight="700">${name}</text>
      <text x="${centerX}" y="${TICKET_LAYOUT.referenceBaseline}" text-anchor="middle" fill="#ffb42c" font-family="${TICKET_FONT_FAMILY}" font-size="${referenceFontSize}" font-weight="600">ID: ${reference}</text>
      <text x="${centerX}" y="${TICKET_LAYOUT.checkInBaseline}" text-anchor="middle" fill="#a90018" font-family="${TICKET_FONT_FAMILY}" font-size="12" font-weight="700" letter-spacing="1">${status}</text>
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
