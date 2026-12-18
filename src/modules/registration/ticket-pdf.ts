import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { pdfSafe } from "@/modules/certificates/pdf";
import {
  ticketArtworkBackgroundJpeg,
  TICKET_ARTWORK_HEIGHT,
  TICKET_ARTWORK_WIDTH,
} from "./ticket-artwork";

export interface ETicketData {
  name: string;
  reference: string;
  eventTitle: string;
  eventDate: string;
  venue: string;
  qrPng: Uint8Array;
}

export async function generateETicketPdf(data: ETicketData): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Influencia e-ticket ${data.reference}`);
  pdf.setProducer("Influencia");
  pdf.setCreator("Influencia");
  const scale = 0.5;
  const page = pdf.addPage([TICKET_ARTWORK_WIDTH * scale, TICKET_ARTWORK_HEIGHT * scale]);
  const titleFont = await pdf.embedFont(StandardFonts.HelveticaBold);
  const background = await pdf.embedJpg(await ticketArtworkBackgroundJpeg());
  page.drawImage(background, { x: 0, y: 0, width: TICKET_ARTWORK_WIDTH * scale, height: TICKET_ARTWORK_HEIGHT * scale });
  const gold = rgb(1, 0.706, 0.173);
  const nameSafe = pdfSafe(titleFont, data.name).text;
  const refSafe = pdfSafe(titleFont, data.reference).text;
  const nameSize = Math.max(9, Math.min(16.5, 235 / Math.max(nameSafe.length * 0.62, 1)));
  const refSize = Math.max(7.5, Math.min(13, 235 / Math.max((refSafe.length + 4) * 0.62, 1)));
  const nameWidth = titleFont.widthOfTextAtSize(nameSafe, nameSize);
  const refLabel = `ID: ${refSafe}`;
  const refWidth = titleFont.widthOfTextAtSize(refLabel, refSize);
  page.drawText(nameSafe, { x: (TICKET_ARTWORK_WIDTH * scale - nameWidth) / 2, y: (TICKET_ARTWORK_HEIGHT - 1044) * scale, size: nameSize, font: titleFont, color: gold });
  page.drawText(refLabel, { x: (TICKET_ARTWORK_WIDTH * scale - refWidth) / 2, y: (TICKET_ARTWORK_HEIGHT - 1085) * scale, size: refSize, font: titleFont, color: gold });
  page.drawText("CHECK-IN", {
    x: 904 * scale, y: (TICKET_ARTWORK_HEIGHT - 1376) * scale, size: 6, font: titleFont, color: rgb(0.663, 0, 0.094),
  });
  const qr = await pdf.embedPng(data.qrPng);
  page.drawImage(qr, { x: 904 * scale, y: (TICKET_ARTWORK_HEIGHT - 1211 - 140) * scale, width: 140 * scale, height: 140 * scale });
  return pdf.save();
}
