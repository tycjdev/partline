// Sheet primitives -> vector PDF (jsPDF, millimetre units).
import { jsPDF } from 'jspdf';

const PT = 72 / 25.4; // points per mm

export function sheetToPDF(sheet, meta = {}) {
  const { width, height } = sheet;
  const doc = new jsPDF({ orientation: width > height ? 'landscape' : 'portrait', unit: 'mm', format: [width, height], compress: true });
  doc.setProperties({ title: meta.title || 'Drawing', creator: 'Partline', subject: meta.subject || '' });
  drawPrims(doc, sheet.prims);
  return doc;
}

/** Draw sheet primitives onto the current page of a jsPDF document. */
export function drawPrims(doc, prims, ox = 0, oy = 0, k = 1) {
  doc.setLineCap('round');
  doc.setLineJoin('round');
  doc.setDrawColor(0);
  doc.setFillColor(0);
  const dash = (d) => doc.setLineDashPattern(d || [], 0);

  const X = (x) => ox + x * k, Y = (y) => oy + y * k;
  for (const p of prims) {
    if (p.t === 'line') {
      doc.setLineWidth(p.w * k);
      dash(p.dash && p.dash.map((v) => v * k));
      doc.line(X(p.x1), Y(p.y1), X(p.x2), Y(p.y2));
    } else if (p.t === 'lines') {
      doc.setLineWidth(p.w * k);
      dash(p.dash && p.dash.map((v) => v * k));
      if (p.dash) doc.setLineCap('butt');
      const s = p.segs;
      for (let i = 0; i < s.length; i += 4) doc.line(X(s[i]), Y(s[i + 1]), X(s[i + 2]), Y(s[i + 3]));
      if (p.dash) doc.setLineCap('round');
    } else if (p.t === 'rect') {
      dash(null);
      doc.setLineWidth(p.sw * k);
      if (p.fill) { doc.setFillColor(p.fill); doc.rect(X(p.x), Y(p.y), p.w * k, p.h * k, 'FD'); doc.setFillColor(0); }
      else doc.rect(X(p.x), Y(p.y), p.w * k, p.h * k, 'S');
    } else if (p.t === 'circle') {
      dash(null);
      doc.setLineWidth(p.sw * k);
      doc.circle(X(p.cx), Y(p.cy), p.r * k, 'S');
    } else if (p.t === 'poly') {
      dash(null);
      const [first0, ...rest0] = p.pts;
      const first = [X(first0[0]), Y(first0[1])];
      const rest = rest0.map((q) => [X(q[0]), Y(q[1])]);
      const rel = rest.map((q, i) => {
        const prev = i === 0 ? first : rest[i - 1];
        return [q[0] - prev[0], q[1] - prev[1]];
      });
      if (p.fill) doc.lines(rel, first[0], first[1], [1, 1], 'F', true);
      else { doc.setLineWidth(p.sw * k); doc.lines(rel, first[0], first[1], [1, 1], 'S', true); }
    } else if (p.t === 'text') {
      doc.setFont('helvetica', p.bold ? 'bold' : 'normal');
      doc.setFontSize(p.s * k * PT);
      doc.setTextColor(p.color || '#000');
      const align = p.anchor === 'middle' ? 'center' : p.anchor === 'end' ? 'right' : 'left';
      const str = p.text.replace('…', '...');
      if (p.rot) {
        // jsPDF ignores `align` on rotated text, so centre it ourselves (rot is -90 here).
        const w = doc.getTextWidth(str);
        const off = align === 'center' ? w / 2 : align === 'right' ? w : 0;
        doc.text(str, X(p.x), Y(p.y) + off, { angle: -p.rot });
      } else doc.text(str, X(p.x), Y(p.y), { align });
    }
  }
  dash(null);
  doc.setTextColor(0);
}
