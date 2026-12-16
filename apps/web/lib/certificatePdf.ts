// A one-page A4 landscape PDF of a certificate, drawn on a canvas and wrapped
// in a minimal PDF, so no PDF library is needed.
import qrcode from "qrcode-generator";
import type { CertConfig } from "@daveup/shared";
import type { SheetData } from "@/components/resources/Certificate";
import { dayOf, plural } from "@/components/resources/kit";

const W = 2339; // A4 landscape at 200 dpi
const H = 1654;

function draw(d: CertConfig, c: SheetData, url: string, sample: boolean): HTMLCanvasElement {
  const cv = Object.assign(document.createElement("canvas"), { width: W, height: H });
  const x = cv.getContext("2d")!;
  x.fillStyle = "#fff";
  x.fillRect(0, 0, W, H);
  x.strokeStyle = d.accent;
  if (d.layout === "classic") {
    x.lineWidth = 8;
    x.strokeRect(70, 70, W - 140, H - 140);
    x.lineWidth = 3;
    x.strokeRect(92, 92, W - 184, H - 184);
  } else if (d.layout === "modern") {
    x.strokeStyle = "#D1D5DB";
    x.lineWidth = 3;
    x.strokeRect(70, 70, W - 140, H - 140);
    x.fillStyle = d.accent;
    x.fillRect(70, 70, W - 140, 44);
  }
  const left = d.layout === "minimal";
  const ax = left ? 180 : W / 2;
  const maxW = W - 360;
  const font = d.layout === "classic" ? "Georgia, serif" : "Inter, Arial, sans-serif";
  x.textAlign = left ? "left" : "center";
  /** One line, made smaller if it is too long for the page. */
  const line = (text: string, y: number, size: number, weight: number, color: string) => {
    let s = size;
    do x.font = `${weight} ${s}px ${font}`;
    while (x.measureText(text).width > maxW && (s -= 2) > 24);
    x.fillStyle = color;
    x.fillText(text, ax, y);
  };
  line(c.issuer.toUpperCase(), 330, 50, 800, d.accent);
  line(d.heading, 450, 76, 800, d.accent);
  line(c.personName, 660, 130, 800, "#111827");
  line(d.line, 780, 48, 400, "#111827");
  line(c.courseTitle, 880, 72, 800, "#111827");
  const facts = [d.showDate && dayOf(c.completedOn), d.showSteps && plural(c.steps, "step")].filter(Boolean).join("  ·  ");
  if (facts) line(facts, 980, 44, 400, "#374151");

  const n = d.signers.length;
  d.signers.forEach((s, i) => {
    const cx = left ? 180 + i * 700 : W / 2 + (i - (n - 1) / 2) * 760;
    x.strokeStyle = "#6B7280";
    x.lineWidth = 3;
    x.beginPath();
    x.moveTo(left ? cx : cx - 280, 1220);
    x.lineTo(left ? cx + 560 : cx + 280, 1220);
    x.stroke();
    x.font = `800 40px ${font}`;
    x.fillStyle = "#111827";
    x.fillText(s.name, cx, 1280, 600);
    x.font = `400 36px ${font}`;
    x.fillStyle = "#374151";
    x.fillText(s.title, cx, 1330, 600);
  });

  const qr = qrcode(0, "M");
  qr.addData(url);
  qr.make();
  const cells = qr.getModuleCount();
  const size = Math.floor(210 / cells);
  const qx = W - 180 - size * cells;
  const qy = H - 170 - size * cells;
  x.fillStyle = "#111827";
  for (let r = 0; r < cells; r++) for (let k = 0; k < cells; k++) if (qr.isDark(r, k)) x.fillRect(qx + k * size, qy + r * size, size, size);
  x.textAlign = "left";
  x.font = `400 32px ${font}`;
  x.fillStyle = "#374151";
  x.fillText(`Code ${c.code}`, 180, H - 215);
  x.fillText(`Check it at ${url}`, 180, H - 170, W - 800);

  if (sample) {
    x.save();
    x.translate(W / 2, H / 2);
    x.rotate(-0.45);
    x.textAlign = "center";
    x.font = "800 420px Arial, sans-serif";
    x.fillStyle = "rgba(185, 28, 28, 0.16)";
    x.fillText("SAMPLE", 0, 140);
    x.restore();
  }
  return cv;
}

/** Wrap one JPEG in a single-page PDF (A4 landscape, 841.89 x 595.28 points). */
export function jpegPdf(jpeg: Uint8Array, w: number, h: number): Blob {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let at = 0;
  const put = (d: string | Uint8Array) => {
    const b = typeof d === "string" ? enc.encode(d) : d;
    parts.push(b);
    at += b.length;
  };
  const obj = (n: number, body: string, stream?: Uint8Array) => {
    offsets[n] = at;
    put(`${n} 0 obj\n${body}\n`);
    if (stream) {
      put("stream\n");
      put(stream);
      put("\nendstream\n");
    }
    put("endobj\n");
  };
  const page = enc.encode("q 841.89 0 0 595.28 0 0 cm /I Do Q");
  put("%PDF-1.4\n");
  obj(1, "<< /Type /Catalog /Pages 2 0 R >>");
  obj(2, "<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  obj(3, "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 841.89 595.28] /Resources << /XObject << /I 4 0 R >> >> /Contents 5 0 R >>");
  obj(4, `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>`, jpeg);
  obj(5, `<< /Length ${page.length} >>`, page);
  const xref = at;
  put(`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts as BlobPart[], { type: "application/pdf" });
}

export function saveBlob(blob: Blob, name: string) {
  const href = URL.createObjectURL(blob);
  Object.assign(document.createElement("a"), { href, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(href), 10_000);
}

export async function certificatePdf(d: CertConfig, c: SheetData, url: string, sample = false): Promise<void> {
  const cv = draw(d, c, url, sample);
  const blob = await new Promise<Blob>((ok, no) => cv.toBlob((b) => (b ? ok(b) : no(new Error("no image"))), "image/jpeg", 0.92));
  saveBlob(jpegPdf(new Uint8Array(await blob.arrayBuffer()), W, H), `${sample ? "sample-" : ""}certificate-${c.code.toLowerCase()}.pdf`);
}
