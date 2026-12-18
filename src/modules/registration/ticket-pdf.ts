import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { pdfSafe } from "@/modules/certificates/pdf";
import {
  TICKET_LAYOUT,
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
  const nameSize = Math.max(TICKET_LAYOUT.nameMinFontSize * scale, Math.min(TICKET_LAYOUT.nameMaxFontSize * scale, TICKET_LAYOUT.textMaxWidth * scale / Math.max(nameSafe.length * 0.62, 1)));
  const refSize = Math.max(TICKET_LAYOUT.referenceMinFontSize * scale, Math.min(TICKET_LAYOUT.referenceMaxFontSize * scale, TICKET_LAYOUT.textMaxWidth * scale / Math.max((refSafe.length + 4) * 0.62, 1)));
  const nameWidth = titleFont.widthOfTextAtSize(nameSafe, nameSize);
  const refLabel = `ID: ${refSafe}`;
  const refWidth = titleFont.widthOfTextAtSize(refLabel, refSize);
  page.drawText(nameSafe, { x: (TICKET_ARTWORK_WIDTH * scale - nameWidth) / 2, y: (TICKET_ARTWORK_HEIGHT - TICKET_LAYOUT.nameBaseline) * scale, size: nameSize, font: titleFont, color: gold });
  page.drawText(refLabel, { x: (TICKET_ARTWORK_WIDTH * scale - refWidth) / 2, y: (TICKET_ARTWORK_HEIGHT - TICKET_LAYOUT.referenceBaseline) * scale, size: refSize, font: titleFont, color: gold });
  const checkIn = "CHECK-IN";
  const checkInSize = 6;
  const checkInWidth = titleFont.widthOfTextAtSize(checkIn, checkInSize);
  page.drawText("CHECK-IN", {
    x: (TICKET_ARTWORK_WIDTH * scale - checkInWidth) / 2,
    y: (TICKET_ARTWORK_HEIGHT - TICKET_LAYOUT.checkInBaseline) * scale,
    size: checkInSize,
    font: titleFont,
    color: rgb(0.663, 0, 0.094),
  });
  const qr = await pdf.embedPng(data.qrPng);
  page.drawImage(qr, {
    x: TICKET_LAYOUT.qrLeft * scale,
    y: (TICKET_ARTWORK_HEIGHT - TICKET_LAYOUT.qrTop - TICKET_LAYOUT.qrSize) * scale,
    width: TICKET_LAYOUT.qrSize * scale,
    height: TICKET_LAYOUT.qrSize * scale,
  });
  return pdf.save();
}
