import { PDFDocument, rgb, StandardFonts } from "pdf-lib";
import { pdfSafe } from "@/modules/certificates/pdf";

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
  const page = pdf.addPage([595.28, 841.89]);
  const { width, height } = page.getSize();
  const titleFont = await pdf.embedFont(StandardFonts.HelveticaBold);
  const bodyFont = await pdf.embedFont(StandardFonts.Helvetica);
  const crimson = rgb(0.702, 0.055, 0.098);
  const charcoal = rgb(0.11, 0.09, 0.09);
  const cream = rgb(1, 0.965, 0.92);
  const gold = rgb(0.965, 0.678, 0.208);
  const centered = (text: string, y: number, size: number, font = bodyFont, color = charcoal) => {
    const safeText = pdfSafe(font, text).text;
    page.drawText(safeText, { x: (width - font.widthOfTextAtSize(safeText, size)) / 2, y, size, font, color });
  };

  page.drawRectangle({ x: 0, y: 0, width, height, color: crimson });
  page.drawRectangle({ x: 52, y: height - 92, width: 38, height: 38, color: gold });
  page.drawText("KAISAN", { x: 108, y: height - 65, size: 20, font: titleFont, color: rgb(1, 1, 1) });
  page.drawText("ASSOCIATES", { x: 108, y: height - 82, size: 11, font: titleFont, color: rgb(1, 1, 1) });
  centered(pdfSafe(titleFont, data.eventTitle).text, height - 205, 28, titleFont, rgb(1, 1, 1));
  centered("E-PASS", height - 238, 16, titleFont, rgb(1, 1, 1));
  centered(data.eventDate, height - 290, 16, titleFont, rgb(1, 1, 1));
  centered(data.venue, height - 315, 12, bodyFont, cream);

  page.drawText("DELEGATE", { x: 88, y: 325, size: 11, font: titleFont, color: gold });
  const nameSafe = pdfSafe(titleFont, data.name).text;
  page.drawText(nameSafe, { x: 88, y: 285, size: nameSafe.length > 24 ? 20 : 24, font: titleFont, color: rgb(1, 1, 1), maxWidth: 300 });
  page.drawText("ID", { x: 88, y: 225, size: 11, font: titleFont, color: gold });
  const refSafe = pdfSafe(titleFont, data.reference).text;
  page.drawText(refSafe, { x: 88, y: 198, size: 19, font: titleFont, color: rgb(1, 1, 1), maxWidth: 300 });

  page.drawRectangle({ x: 350, y: 98, width: 190, height: 190, color: rgb(1, 1, 1) });
  const qr = await pdf.embedPng(data.qrPng);
  page.drawImage(qr, { x: 366, y: 114, width: 158, height: 158 });
  centered("CHECK-IN QR", 82, 11, titleFont, rgb(1, 1, 1));
  return pdf.save();
}
