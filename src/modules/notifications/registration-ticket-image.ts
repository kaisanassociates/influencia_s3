import { ImageResponse } from "next/og";
import type { ReactElement } from "react";
import sharp from "sharp";

export interface RegistrationTicketImageData {
  name: string;
  reference: string;
  eventTitle: string;
  eventDate: string;
  venue: string;
  qrPng: Uint8Array;
  confirmed: boolean;
}

function wrap(value: string, maxChars: number, maxLines: number) {
  const words = value.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && next.length > maxChars) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const clipped = lines.slice(0, maxLines);
    clipped[maxLines - 1] = `${clipped[maxLines - 1].slice(0, maxChars - 1)}…`;
    return clipped;
  }
  return lines.length ? lines : ["To be announced"];
}

export async function generateRegistrationTicketImage(data: RegistrationTicketImageData): Promise<Buffer> {
  const titleLines = wrap(data.eventTitle, 22, 2);
  const nameLines = wrap(data.name, 24, 2);
  const titleFontSize = titleLines.length > 1 ? 50 : 58;
  const status = data.confirmed ? "CHECK-IN QR" : "QR ACTIVE AFTER APPROVAL";
  const background = data.confirmed ? "#9c1827" : "#3b1d23";

  const element = {
    type: "div",
    props: {
      style: {
        width: 1280,
        height: 720,
        display: "flex",
        position: "relative",
        flexDirection: "column",
        alignItems: "center",
        backgroundColor: background,
        fontFamily: "sans-serif",
        color: "#ffffff",
      },
      children: [
        {
          type: "div",
          props: {
            style: {
              display: "flex",
              alignItems: "center",
              marginTop: 42,
            },
            children: [
              {
                type: "div",
                props: {
                  style: {
                    width: 34,
                    height: 34,
                    borderRadius: 5,
                    backgroundColor: "#f6ad35",
                    marginRight: 16,
                  },
                },
              },
              {
                type: "div",
                props: {
                  style: { display: "flex", flexDirection: "column" },
                  children: [
                    { type: "div", props: { style: { fontSize: 20, lineHeight: "22px", fontWeight: 900, letterSpacing: "3px" }, children: "KAISAN" } },
                    { type: "div", props: { style: { fontSize: 12, lineHeight: "16px", fontWeight: 800, letterSpacing: "2px" }, children: "ASSOCIATES" } },
                  ],
                },
              },
            ],
          },
        },
        {
          type: "div",
          props: {
            style: {
              marginTop: 38,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              textAlign: "center",
            },
            children: titleLines.map((line) => ({
              type: "div",
              props: {
                style: {
                  fontSize: titleFontSize,
                  lineHeight: titleLines.length > 1 ? "58px" : "68px",
                  fontWeight: 900,
                  letterSpacing: "-2px",
                },
                children: line,
              },
            })),
          },
        },
        {
          type: "div",
          props: {
            style: { marginTop: 12, fontSize: 18, fontWeight: 800, letterSpacing: "8px" },
            children: "E-PASS",
          },
        },
        {
          type: "div",
          props: {
            style: { marginTop: 20, fontSize: 24, lineHeight: "30px", fontWeight: 700, textAlign: "center" },
            children: data.eventDate,
          },
        },
        {
          type: "div",
          props: {
            style: { marginTop: 6, maxWidth: 860, fontSize: 16, lineHeight: "22px", color: "#f3d5d9", textAlign: "center" },
            children: data.venue,
          },
        },
        {
          type: "div",
          props: {
            style: {
              position: "absolute",
              left: 78,
              bottom: 42,
              width: 760,
              height: 170,
              display: "flex",
              flexDirection: "column",
              justifyContent: "center",
            },
            children: [
              { type: "div", props: { style: { fontSize: 14, lineHeight: "18px", fontWeight: 900, letterSpacing: "4px", color: "#f6ad35" }, children: "DELEGATE" } },
              {
                type: "div",
                props: {
                  style: { marginTop: 8, display: "flex", flexDirection: "column" },
                  children: nameLines.map((line) => ({
                    type: "div",
                    props: { style: { fontSize: 34, lineHeight: "40px", fontWeight: 900 }, children: line },
                  })),
                },
              },
              {
                type: "div",
                props: {
                  style: { marginTop: 12, display: "flex", alignItems: "baseline" },
                  children: [
                    { type: "div", props: { style: { marginRight: 12, fontSize: 13, fontWeight: 900, letterSpacing: "3px", color: "#f6ad35" }, children: "ID" } },
                    { type: "div", props: { style: { fontSize: 22, fontWeight: 900, letterSpacing: "2px" }, children: data.reference } },
                  ],
                },
              },
            ],
          },
        },
        {
          type: "div",
          props: {
            style: {
              position: "absolute",
              right: 82,
              bottom: 42,
              width: 220,
              height: 220,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              backgroundColor: "#ffffff",
              borderRadius: 8,
            },
            children: [
              {
                type: "div",
                props: {
                  style: {
                    position: "absolute",
                    top: 8,
                    left: 7,
                    width: 206,
                    height: 178,
                    backgroundColor: "#ffffff",
                  },
                },
              },
              {
                type: "div",
                props: {
                  style: { marginTop: 191, fontSize: 11, lineHeight: "14px", fontWeight: 900, letterSpacing: "1px", color: "#9c1827", textAlign: "center" },
                  children: status,
                },
              },
            ],
          },
        },
      ],
    },
  } as unknown as ReactElement;

  const basePng = Buffer.from(
    await new ImageResponse(element, { width: 1280, height: 720 }).arrayBuffer(),
  );

  return sharp(basePng)
    .composite([{ input: Buffer.from(data.qrPng), left: 984, top: 464 }])
    .png({ compressionLevel: 9 })
    .toBuffer();
}
