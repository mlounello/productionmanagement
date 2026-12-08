import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

export type BookPdfSection = { heading: string; lines: string[] };
const ink = rgb(0.1,0.17,0.14);
const green = rgb(0.05,0.32,0.22);
const muted = rgb(0.3,0.36,0.33);
const width = 612;
const height = 792;
const margin = 48;

function drawable(value: string, font: PDFFont) {
  return [...value.replace(/[\r\t]/g," ").replace(/[–—‑]/g,"-")].map(character => {
    try { font.encodeText(character); return character; }
    catch { return "?"; }
  }).join("");
}

function wrap(value: string, font: PDFFont, size: number): string[] {
  const available = width - margin * 2;
  return value.split("\n").flatMap(paragraph => {
    const words = drawable(paragraph,font).trim().split(/\s+/);
    const lines: string[] = [];
    let line = "";
    for (const word of words) {
      const proposed = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(proposed,size) <= available) {
        line = proposed;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      for (const character of word) {
        if (font.widthOfTextAtSize(line+character,size) > available) {
          lines.push(line);
          line = "";
        }
        line += character;
      }
    }
    return [...lines,line];
  });
}

export async function productionBookPdf(title: string, subtitle: string, sections: BookPdfSection[]) {
  const pdf = await PDFDocument.create();
  const body = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  pdf.setTitle(title);
  pdf.setCreator("ProdMind");
  let page: PDFPage;
  let y = 0;
  function beginPage() {
    page = pdf.addPage([width,height]);
    page.drawRectangle({ x:0,y:height-14,width,height:14,color:green });
    page.drawText("PRODMIND   /   PRODUCTION BOOK",{x:margin,y:height-46,size:10,font:bold,color:green});
    y = height - 78;
  }
  function write(text: string, font: PDFFont, size: number, color: ReturnType<typeof rgb>) {
    for (const line of wrap(text,font,size)) {
      if (y < 64) beginPage();
      if (line) page.drawText(line,{ x:margin,y,size,font,color });
      y -= size + 5;
    }
  }
  beginPage();
  write(title,bold,23,ink);
  write(subtitle,body,10,muted);
  y -= 15;
  for (const section of sections) {
    if (y < 104) beginPage();
    write(section.heading,bold,13,green);
    for (const line of section.lines) write(line,body,10,ink);
    y -= 12;
  }
  const pages = pdf.getPages();
  for (const [index, current] of pages.entries()) {
    current.drawLine({start:{x:margin,y:48},end:{x:width-margin,y:48},thickness:0.7,color:green});
    current.drawText(`ProdMind  |  Page ${index+1} of ${pages.length}`,{x:margin,y:30,size:9,font:body,color:muted});
  }
  return pdf.save();
}
