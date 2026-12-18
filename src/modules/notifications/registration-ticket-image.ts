import sharp from "sharp";
import {
  escapeSvgText,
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
  const nameFontSize = Math.max(18, Math.min(33, 470 / Math.max(name.length * 0.62, 1)));
  const referenceFontSize = Math.max(15, Math.min(26, 470 / Math.max(reference.length * 0.62, 1)));
  const status = data.confirmed ? "CHECK-IN" : "CHECK-IN AFTER APPROVAL";
  const svg = Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${TICKET_ARTWORK_WIDTH}" height="${TICKET_ARTWORK_HEIGHT}">
      <text x="531.5" y="1044" text-anchor="middle" fill="#ffb42c" font-family="Arial, sans-serif" font-size="${nameFontSize}" font-weight="700">${name}</text>
      <text x="531.5" y="1085" text-anchor="middle" fill="#ffb42c" font-family="Arial, sans-serif" font-size="${referenceFontSize}" font-weight="600">ID: ${reference}</text>
      <text x="974" y="1376" text-anchor="middle" fill="#a90018" font-family="Arial, sans-serif" font-size="12" font-weight="700" letter-spacing="1">${status}</text>
    </svg>
  `);
  const background = await ticketArtworkBackground();
  const qr = await sharp(Buffer.from(data.qrPng)).resize(140, 140).png().toBuffer();

  return sharp(background)
    .composite([
      { input: svg },
      { input: qr, left: 904, top: 1211 },
    ])
    .png({ compressionLevel: 9 })
    .toBuffer();
}
