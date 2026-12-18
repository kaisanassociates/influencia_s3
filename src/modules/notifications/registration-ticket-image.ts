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
  const nameFontSize = Math.max(18, Math.min(42, 470 / Math.max(name.length * 0.62, 1)));
  const referenceFontSize = Math.max(15, Math.min(34, 470 / Math.max(reference.length * 0.62, 1)));
  const status = data.confirmed ? "CHECK-IN" : "CHECK-IN AFTER APPROVAL";
  const centerX = TICKET_ARTWORK_WIDTH / 2;
  const qrSize = 156;
  const qrLeft = Math.floor(centerX - qrSize / 2);
  const qrTop = 921;
  const svg = Buffer.from(`
    <svg xmlns="http://www.w3.org/2000/svg" width="${TICKET_ARTWORK_WIDTH}" height="${TICKET_ARTWORK_HEIGHT}">
      <text x="${centerX}" y="1108" text-anchor="middle" fill="#ffb42c" font-family="Arial, sans-serif" font-size="${nameFontSize}" font-weight="700">${name}</text>
      <text x="${centerX}" y="1144" text-anchor="middle" fill="#ffb42c" font-family="Arial, sans-serif" font-size="${referenceFontSize}" font-weight="600">ID: ${reference}</text>
      <text x="${centerX}" y="1356" text-anchor="middle" fill="#a90018" font-family="Arial, sans-serif" font-size="12" font-weight="700" letter-spacing="1">${status}</text>
    </svg>
  `);
  const background = await ticketArtworkBackground();
  const qr = await sharp(Buffer.from(data.qrPng)).resize(qrSize, qrSize).png().toBuffer();

  return sharp(background)
    .composite([
      { input: svg },
      { input: qr, left: qrLeft, top: qrTop },
    ])
    .png({ compressionLevel: 9 })
    .toBuffer();
}
