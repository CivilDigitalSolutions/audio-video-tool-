import type { jsPDF } from 'jspdf';
import { CHECK_LABELS, linesToCheck, showConfidence } from '../confidence';
import { clock } from '../format';
import type { AnalysisResult } from '../types';
import { MISTAKES_NOTICE, describeFrame, summaryRows } from './shared';

const PAGE = { width: 210, height: 297, margin: 18 };
const PLUM = '#7D0A70';
const GREY = '#2A3038';
const LINE_HEIGHT = 1.35;
const PT_TO_MM = 25.4 / 72;

/** Characters that the fonts built into every PDF reader can show. */
export const fitsBuiltInFont = (text: string) => /^[\x20-\x7E\u00A0-\u00FF€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ\n]*$/.test(text);

const isRightToLeft = (text: string) => /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/.test(text);

/** Lays text out down the page, adding pages as it fills them. */
export class Writer {
  private y = PAGE.margin;
  private readonly doc: jsPDF;
  constructor(doc: jsPDF) {
    this.doc = doc;
  }

  private room(height: number) {
    if (this.y + height > PAGE.height - PAGE.margin) {
      this.doc.addPage();
      this.y = PAGE.margin;
    }
  }

  gap(mm: number) {
    this.y += mm;
  }

  /** Writes a block at `x`, with an optional label in the left margin of its first line. */
  text(text: string, { x = PAGE.margin, size = 10, bold = false, colour = GREY, label = '' } = {}) {
    const width = PAGE.width - PAGE.margin - x;
    const step = size * PT_TO_MM * LINE_HEIGHT;
    const drawLabel = (row: number) => {
      if (!label || row > 0) return;
      this.doc.setFont('helvetica', 'bold').setFontSize(size).setTextColor(PLUM);
      this.doc.text(label, PAGE.margin, this.y + step * 0.75);
    };
    if (fitsBuiltInFont(text)) {
      this.doc.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size);
      const lines = this.doc.splitTextToSize(text, width) as string[];
      lines.forEach((line, row) => {
        this.room(step);
        drawLabel(row);
        this.doc.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size).setTextColor(colour);
        this.doc.text(line, x, this.y + step * 0.75);
        this.y += step;
      });
      return;
    }
    // Other scripts are drawn with the device's own fonts and placed as pictures.
    renderLines(text, width / PT_TO_MM, size, bold, colour).forEach((canvas, row) => {
      this.room(step);
      drawLabel(row);
      this.doc.addImage(canvas, 'PNG', x, this.y, width, step, undefined, 'FAST');
      this.y += step;
    });
  }

  heading(text: string) {
    this.room(24);
    this.gap(6);
    this.text(text, { size: 14, bold: true, colour: PLUM });
    this.gap(2);
  }

  /** A picture with a few lines of text beside it, kept together on one page. */
  picture(jpeg: string | null, size: { width: number; height: number }, lines: string[]) {
    // Room for the text too, which can be taller than the picture when there is a long note.
    this.room(Math.max(size.height, lines.join(' ').length / 12) + 12);
    const top = this.y;
    if (jpeg) this.doc.addImage(jpeg, 'JPEG', PAGE.margin, top, size.width, size.height);
    lines.forEach((line, row) => this.text(line, { x: PAGE.margin + size.width + 5, bold: row === 0 }));
    this.y = Math.max(this.y, top + size.height) + 4;
  }

  /** A row with a time or label on the left and text on the right. */
  row(label: string, text: string, x: number) {
    this.text(text || ' ', { x, label });
    this.gap(1.2);
  }
}

function renderLines(text: string, widthPt: number, size: number, bold: boolean, colour: string): HTMLCanvasElement[] {
  const scale = 3;
  const font = `${bold ? 'bold ' : ''}${size}px system-ui, sans-serif`;
  const measure = document.createElement('canvas').getContext('2d')!;
  measure.font = font;
  // Chinese, Japanese and Thai have no spaces to break at, so long words are broken by character.
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/(\s+)/)) {
    const pieces = measure.measureText(word).width > widthPt ? [...word] : [word];
    for (const piece of pieces) {
      if (line && measure.measureText(line + piece).width > widthPt) {
        lines.push(line.trim());
        line = '';
      }
      line += piece;
    }
  }
  if (line.trim()) lines.push(line.trim());

  return lines.map((content) => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(widthPt * scale);
    canvas.height = Math.ceil(size * LINE_HEIGHT * scale);
    const context = canvas.getContext('2d')!;
    context.scale(scale, scale);
    context.font = font;
    context.fillStyle = colour;
    context.textBaseline = 'alphabetic';
    const rtl = isRightToLeft(content);
    context.direction = rtl ? 'rtl' : 'ltr';
    context.textAlign = 'start';
    context.fillText(content, rtl ? widthPt : 0, size * LINE_HEIGHT * 0.75);
    return canvas;
  });
}

/** Makes a report with the shared title block and page numbers. */
export async function makePdf(title: string, heading: string, notice: string, fill: (page: Writer) => void): Promise<Blob> {
  const { jsPDF: PDF } = await import('jspdf');
  const doc = new PDF({ unit: 'mm', format: 'a4', compress: true });
  doc.setProperties({ title, creator: __APP_NAME__ });
  doc.setLanguage('en-GB');
  const page = new Writer(doc);
  page.text(__APP_NAME__, { size: 10, bold: true, colour: PLUM });
  page.text(heading, { size: 20, bold: true });
  page.gap(1);
  page.text(notice, { size: 9 });
  fill(page);

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(GREY);
    doc.text(`Page ${i} of ${pages}`, PAGE.width - PAGE.margin, PAGE.height - 9, { align: 'right' });
  }
  return doc.output('blob');
}

export const toPdf = (result: AnalysisResult) =>
  makePdf(`Analysis of ${result.fileName}`, 'Analysis report', MISTAKES_NOTICE, (page) => writeAnalysis(page, result));

function writeAnalysis(page: Writer, result: AnalysisResult) {
  page.heading('Summary');
  for (const [label, value] of summaryRows(result)) page.row(label, value, 72);

  if (result.transcript || result.segments.length > 0) {
    page.heading('Transcript');
    if (result.segments.length === 0) page.text('No words were recognised.');
    const reasons = linesToCheck(result.segments);
    for (const s of result.segments) {
      page.row(clock(s.start), s.text, 36);
      const reason = reasons.get(s.id);
      if (!reason) continue;
      const score = reason === 'unsure' ? ` (${showConfidence(s.confidence!)})` : '';
      page.text(`${CHECK_LABELS[reason]}${score}`, { x: 36, size: 8, bold: true, colour: PLUM });
      page.gap(1.2);
    }
  }
  if (result.regions && result.regions.length > 0) {
    page.heading('Speech sections');
    for (const r of result.regions) {
      page.row(clock(r.start), `to ${clock(r.end)}, ${(r.end - r.start).toFixed(1)} seconds${r.confidence === undefined ? '' : ` (${showConfidence(r.confidence)})`}`, 36);
    }
  }
  if (result.frames.length > 0) {
    page.heading('Faces and objects');
    page.text('Faces are detected, not identified.', { size: 9 });
    page.gap(1);
    for (const frame of result.frames) page.row(clock(frame.time), describeFrame(frame), 36);
  }
  if (result.screenText.length > 0) {
    page.heading('On-screen text');
    for (const t of result.screenText) page.row(clock(t.time), `${t.text.replace(/\s+/g, ' ').trim()} (${showConfidence(t.confidence)})`, 36);
  }
}
