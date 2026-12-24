// Lays out projected views on a drawing sheet with dimensions and a title block.
// Output is a list of simple primitives in sheet millimetres (y down), which the
// SVG and PDF writers both draw.

export const SHEETS = {
  A4: [297, 210],
  A3: [420, 297],
  A2: [594, 420],
  Letter: [279.4, 215.9],
  Tabloid: [431.8, 279.4],
};

const SCALES = [20, 10, 5, 4, 2, 1, 0.5, 0.4, 0.25, 0.2, 0.1, 0.05, 0.04, 0.025, 0.02, 0.01, 0.005, 0.002, 0.001];
const scaleLabel = (s) => (s >= 1 ? `${s}:1` : `1:${Math.round(10 / s) / 10}`);

const W = { visible: 0.5, hidden: 0.3, thin: 0.25, frame: 0.7, cell: 0.35 };
const HIDDEN_DASH = [2.4, 1.2];
const TEXT = 3.2;

export function formatLength(mm, units) {
  if (units === 'in') {
    const v = mm / 25.4;
    return v.toFixed(v >= 100 ? 2 : 3).replace(/0+$/, '').replace(/\.$/, '');
  }
  const v = Math.round(mm * 10) / 10;
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

function fit(text, widthMM, size) {
  const max = Math.floor(widthMM / (size * 0.56));
  return text.length > max ? text.slice(0, Math.max(1, max - 1)) + '…' : text;
}

/**
 * views: { front, top, right|left, iso? } each from projectView()
 * opts: { size, projection, units, hidden, iso, dims, unitMM, title, partNo, material, qty, company, drawnBy, rev, date }
 */
export function layoutSheet(views, opts) {
  const [SW, SH] = SHEETS[opts.size] || SHEETS.A3;
  const P = [];
  const line = (x1, y1, x2, y2, w = W.thin, dash = null) => P.push({ t: 'line', x1, y1, x2, y2, w, dash });
  const text = (x, y, s, str, o = {}) => P.push({ t: 'text', x, y, s, text: String(str), anchor: o.anchor || 'start', rot: o.rot || 0, bold: !!o.bold, color: o.color || '#000' });

  // Frame and zones
  const M = 10;
  const fx0 = M, fy0 = M, fx1 = SW - M, fy1 = SH - M;
  P.push({ t: 'rect', x: fx0, y: fy0, w: fx1 - fx0, h: fy1 - fy0, sw: W.frame });
  const zonesX = Math.max(4, Math.round((fx1 - fx0) / 50));
  const zonesY = Math.max(3, Math.round((fy1 - fy0) / 50));
  for (let i = 0; i <= zonesX; i++) {
    const x = fx0 + ((fx1 - fx0) * i) / zonesX;
    if (i > 0 && i < zonesX) { line(x, fy0, x, fy0 - 4, W.thin); line(x, fy1, x, fy1 + 4, W.thin); }
    if (i < zonesX) {
      const cx = x + (fx1 - fx0) / zonesX / 2;
      text(cx, fy0 - 3.2, 2.5, i + 1, { anchor: 'middle', color: '#444' });
      text(cx, fy1 + 5.6, 2.5, i + 1, { anchor: 'middle', color: '#444' });
    }
  }
  for (let j = 0; j <= zonesY; j++) {
    const y = fy0 + ((fy1 - fy0) * j) / zonesY;
    if (j > 0 && j < zonesY) { line(fx0, y, fx0 - 4, y, W.thin); line(fx1, y, fx1 + 4, y, W.thin); }
    if (j < zonesY) {
      const cy = y + (fy1 - fy0) / zonesY / 2 + 0.9;
      const L = String.fromCharCode(65 + j);
      text(fx0 - 5, cy, 2.5, L, { anchor: 'middle', color: '#444' });
      text(fx1 + 5, cy, 2.5, L, { anchor: 'middle', color: '#444' });
    }
  }

  // Title block
  const TBW = Math.min(180, (fx1 - fx0) * 0.62), TBH = 48;
  const tbx = fx1 - TBW, tby = fy1 - TBH;

  const gap = 22, dimSpace = 14, labelSpace = 9;
  const k = (v) => v * opts.unitMM; // model units -> mm
  const span = (b) => ({ w: k(b.maxX - b.minX), h: k(b.maxY - b.minY) });
  const third = opts.projection !== 'first';
  const side = third ? views.right : views.left;
  const F = span(views.front.bounds), T = span(views.top.bounds), S = span(side.bounds);
  const leftDim = opts.dims ? dimSpace : 0;
  const bottomDim = opts.dims ? dimSpace : 0;
  const FW = fx1 - fx0, FH = fy1 - fy0;

  // Relative layout of the three views at scale s (origin = top-left of the view column).
  const compose = (s) => {
    const colW = Math.max(F.w, T.w) * s;
    const r = { colW };
    const sideW = Math.max(S.w * s, 28); // room for the words under a narrow view
    const sideX = colW + gap + (sideW - S.w * s) / 2;
    if (third) {
      r.top = { x: (colW - T.w * s) / 2, y: 0 };
      r.front = { x: (colW - F.w * s) / 2, y: T.h * s + labelSpace + gap };
      r.side = { x: sideX, y: r.front.y + (F.h - S.h) * s };
      r.h = r.front.y + F.h * s + bottomDim + labelSpace;
      r.sideBottom = r.h;
    } else {
      r.front = { x: (colW - F.w * s) / 2, y: 0 };
      r.side = { x: sideX, y: (F.h - S.h) * s };
      r.top = { x: (colW - T.w * s) / 2, y: F.h * s + labelSpace + gap };
      r.h = r.top.y + T.h * s + bottomDim + labelSpace;
      r.sideBottom = F.h * s + bottomDim + labelSpace;
    }
    r.w = colW + gap + sideW;
    return r;
  };

  // Try scales from large to small; the iso view goes in the free corner
  // of the layout, or failing that in a column above the title block.
  const minIso = { w: FW * 0.2, h: FH * 0.22 };
  const I = views.iso ? span(views.iso.bounds) : { w: 1, h: 1 };
  let plan = null;
  for (const s of SCALES) {
    const r = compose(s);
    const ox = fx0 + 8 + leftDim, oy = fy0 + 8;
    if (leftDim + r.w > FW - 16 || r.h > FH - 14) continue;
    const right = ox + r.w, bottom = oy + r.h, colRight = ox + r.colW;
    const hitsTB = third
      ? right > tbx - 4 && bottom > tby - 4
      : (colRight > tbx - 4 && bottom > tby - 4) || (right > tbx - 4 && oy + r.sideBottom > tby - 4);
    if (hitsTB) continue;
    if (!opts.iso || !views.iso) { plan = { s, r, ox, oy }; break; }
    // Candidate spots for the isometric view; take the one where it can be drawn largest.
    const cands = [
      { x0: right + gap, x1: fx1 - 8, y0: fy0 + 8, y1: tby - 16 },
      third
        ? { x0: ox + r.side.x, x1: fx1 - 8, y0: fy0 + 8, y1: oy + r.side.y - 14 }
        : { x0: colRight + gap, x1: fx1 - 8, y0: oy + r.sideBottom + 6, y1: tby - 16 },
    ];
    if (right < tbx - 6) cands.push({ x0: tbx + 8, y0: fy0 + 10, x1: fx1 - 8, y1: tby - 16 });
    let best = null, bestFit = 0;
    for (const c of cands) {
      const fitS = Math.min((c.x1 - c.x0) / I.w, (c.y1 - c.y0) / I.h);
      if (c.x1 - c.x0 > 0 && c.y1 - c.y0 > 0 && fitS > bestFit) { best = c; bestFit = fitS; }
    }
    if (best && (bestFit >= s * 0.5 || (best.x1 - best.x0 >= minIso.w && best.y1 - best.y0 >= minIso.h))) { plan = { s, r, ox, oy, isoBox: best }; break; }
  }
  if (!plan) {
    const s = SCALES[SCALES.length - 1];
    plan = { s, r: compose(s), ox: fx0 + 8 + leftDim, oy: fy0 + 8, isoBox: opts.iso ? { x0: tbx + 8, y0: fy0 + 10, x1: fx1 - 8, y1: tby - 16 } : null };
  }
  const { s, r } = plan;
  // Centre the views in the space they have.
  let { ox, oy } = plan;
  if (!opts.iso || !plan.isoBox || plan.isoBox.x0 >= tbx) {
    const availR = opts.iso ? tbx - 8 : fx1 - 8;
    const freeX = availR - (ox + r.w);
    // Views that reach over the title block have to stay above it.
    const availB = opts.iso && freeX >= 0 ? fy1 - 8 : tby - 4;
    const freeY = availB - (oy + r.h);
    if (freeX > 0) ox += freeX / 2;
    if (freeY > 0) oy += freeY * 0.4;
  } else {
    const freeY = (third ? fy1 - 8 : fy1 - 8) - (oy + r.h);
    if (freeY > 0 && third) oy += Math.min(freeY * 0.4, Math.max(0, (tby - 4) - (oy + r.h)) * 0.5);
    if (freeY > 0 && third) plan.isoBox.y1 = oy + r.side.y - 14;
  }

  // Place a view: returns its paper box
  const place = (view, x, y, scale) => {
    const b = view.bounds;
    const f = scale * opts.unitMM;
    const toP = (vx, vy) => [x + (vx - b.minX) * f, y + (b.maxY - vy) * f];
    const segs = (list) => {
      const out = new Float32Array(list.length * 4);
      list.forEach((sg, i) => {
        const [a, c] = toP(sg[0], sg[1]);
        const [d, e] = toP(sg[2], sg[3]);
        out.set([a, c, d, e], i * 4);
      });
      return out;
    };
    if (opts.hidden && view.hidden.length) P.push({ t: 'lines', segs: segs(view.hidden), w: W.hidden, dash: HIDDEN_DASH });
    P.push({ t: 'lines', segs: segs(view.visible), w: W.visible, dash: null });
    return { x0: x, y0: y, x1: x + (b.maxX - b.minX) * f, y1: y + (b.maxY - b.minY) * f };
  };

  const dimH = (bx, yLine, valueMM) => {
    const x0 = bx.x0, x1 = bx.x1;
    const from = yLine > bx.y1 ? bx.y1 + 1.5 : bx.y0 - 1.5;
    const dir = yLine > bx.y1 ? 1 : -1;
    line(x0, from, x0, yLine + dir * 2, W.thin);
    line(x1, from, x1, yLine + dir * 2, W.thin);
    const str = formatLength(valueMM, opts.units);
    if (x1 - x0 < Math.max(9, str.length * TEXT * 0.6 + 4)) {
      // Too narrow: arrows outside, value to the right
      line(x0 - 5, yLine, x1 + 5, yLine, W.thin);
      arrow(P, x0, yLine, -1, 0);
      arrow(P, x1, yLine, 1, 0);
      text(x1 + 6, yLine + 1.2, TEXT, str, { anchor: 'start' });
    } else {
      line(x0, yLine, x1, yLine, W.thin);
      arrow(P, x0, yLine, 1, 0);
      arrow(P, x1, yLine, -1, 0);
      text((x0 + x1) / 2, yLine - 1.3, TEXT, str, { anchor: 'middle' });
    }
  };
  const dimV = (bx, xLine, valueMM) => {
    const y0 = bx.y0, y1 = bx.y1;
    line(bx.x0 - 1.5, y0, xLine - 2, y0, W.thin);
    line(bx.x0 - 1.5, y1, xLine - 2, y1, W.thin);
    const str = formatLength(valueMM, opts.units);
    if (y1 - y0 < Math.max(9, str.length * TEXT * 0.6 + 4)) {
      line(xLine, y0 - 5, xLine, y1 + 5, W.thin);
      arrow(P, xLine, y0, 0, -1);
      arrow(P, xLine, y1, 0, 1);
      text(xLine - 1.3, y0 - 6, TEXT, str, { anchor: 'start', rot: -90 });
    } else {
      line(xLine, y0, xLine, y1, W.thin);
      arrow(P, xLine, y0, 0, 1);
      arrow(P, xLine, y1, 0, -1);
      text(xLine - 1.3, (y0 + y1) / 2, TEXT, str, { anchor: 'middle', rot: -90 });
    }
  };
  const label = (bx, str, yBelow) => text((bx.x0 + bx.x1) / 2, yBelow, 3.5, str, { anchor: 'middle', bold: true });

  const fBox = place(views.front, ox + r.front.x, oy + r.front.y, s);
  const tBox = place(views.top, ox + r.top.x, oy + r.top.y, s);
  const sBox = place(side, ox + r.side.x, oy + r.side.y, s);
  if (third) {
    if (opts.dims) {
      dimH(fBox, fBox.y1 + 10, F.w);
      dimV(fBox, fBox.x0 - 10, F.h);
      dimV(tBox, tBox.x0 - 10, T.h);
      dimH(sBox, sBox.y1 + 10, S.w);
    }
    label(tBox, `${views.top.label} VIEW`, tBox.y1 + 7);
    label(fBox, `${views.front.label} VIEW`, fBox.y1 + bottomDim + 7);
    label(sBox, `${side.label} VIEW`, sBox.y1 + bottomDim + 7);
  } else {
    if (opts.dims) {
      dimV(fBox, fBox.x0 - 10, F.h);
      dimH(sBox, sBox.y1 + 10, S.w);
      dimV(tBox, tBox.x0 - 10, T.h);
      dimH(tBox, tBox.y1 + 10, T.w);
    }
    label(fBox, `${views.front.label} VIEW`, fBox.y1 + 7);
    label(sBox, `${side.label} VIEW`, sBox.y1 + bottomDim + 7);
    label(tBox, `${views.top.label} VIEW`, tBox.y1 + bottomDim + 7);
  }

  // Isometric view
  if (opts.iso && views.iso && plan.isoBox) {
    const box = plan.isoBox;
    let si = SCALES[SCALES.length - 1];
    for (const c of SCALES) if (c <= s * 1.0001 && I.w * c <= box.x1 - box.x0 && I.h * c <= box.y1 - box.y0) { si = c; break; }
    const ix = box.x0 + (box.x1 - box.x0 - I.w * si) / 2;
    const iy = box.y0 + (box.y1 - box.y0 - I.h * si) / 2;
    const iBox = place({ ...views.iso, hidden: [] }, ix, iy, si);
    plan.isoDrawn = { x0: iBox.x0, y0: iBox.y0, x1: iBox.x1, y1: iBox.y1 + 12 };
    label(iBox, 'ISOMETRIC VIEW', iBox.y1 + 7);
    if (si !== s) text((iBox.x0 + iBox.x1) / 2, iBox.y1 + 11.5, 2.5, `SCALE ${scaleLabel(si)}`, { anchor: 'middle', color: '#333' });
  }

  // Parts list (assembly drawings): right-aligned above the title block
  if (opts.bom && opts.bom.length) {
    const cols = [
      { h: 'ITEM', w: 9, k: 'item', a: 'middle' },
      { h: 'PART NO.', w: 20, k: 'partNo' },
      { h: 'DESCRIPTION', w: 54, k: 'name' },
      { h: 'MATERIAL', w: 42, k: 'material' },
      { h: 'QTY', w: 9, k: 'qty', a: 'middle' },
    ];
    const bw = cols.reduce((a, c) => a + c.w, 0);
    const bx = fx1 - bw;
    const occupied = [];
    const compBox = { x0: ox - leftDim, y0: oy, x1: ox + r.w, y1: oy + r.h };
    occupied.push(compBox);
    if (plan.isoDrawn) occupied.push(plan.isoDrawn);
    let rowH = 5.2, rows = opts.bom;
    const fits = (h) => !occupied.some((o) => o.x1 > bx - 3 && o.y1 > tby - h - 3);
    while (!fits((rows.length + 1) * rowH) && rowH > 3.9) rowH -= 0.3;
    while (rows.length > 3 && !fits((rows.length + 1) * rowH)) rows = rows.slice(0, rows.length - 1);
    if (fits((rows.length + 1) * rowH)) {
      const by = tby - (rows.length + 1) * rowH;
      const ts = Math.min(2.6, rowH * 0.5);
      let cx = bx;
      for (const c of cols) {
        P.push({ t: 'rect', x: cx, y: by, w: c.w, h: (rows.length + 1) * rowH, sw: W.cell });
        cx += c.w;
      }
      // rows listed bottom-up from the title block, as is usual
      const rowsDraw = [...rows].reverse();
      for (let i = 0; i <= rows.length; i++) {
        const y = by + i * rowH;
        if (i > 0) line(bx, y, fx1, y, i === rows.length ? W.cell : 0.18);
        cx = bx;
        for (const c of cols) {
          const isHead = i === rows.length;
          const v = isHead ? c.h : String(rowsDraw[i][c.k] ?? '');
          const tx = c.a === 'middle' ? cx + c.w / 2 : cx + 1.4;
          text(tx, y + rowH / 2 + ts * 0.36, isHead ? 1.9 : ts, fit(v, c.w - 2.4, isHead ? 1.9 : ts), { anchor: c.a || 'start', bold: isHead, color: isHead ? '#555' : '#000' });
          cx += c.w;
        }
      }
      if (rows.length < opts.bom.length) text(bx, by - 1.5, 2.2, `+${opts.bom.length - rows.length} more parts, see parts list`, { color: '#333' });
    }
  }

  // Title block
  P.push({ t: 'rect', x: tbx, y: tby, w: TBW, h: TBH, sw: W.frame, fill: '#fff' });
  const c1 = TBW * (120 / 180);
  const u = TBW / 180;
  const rows = [tby, tby + 16, tby + 26, tby + 36, tby + 48];
  const cells = [
    { x: 0, y: 0, w: c1, h: 16, label: 'TITLE', value: opts.title, big: true },
    { x: c1, y: 0, w: TBW - c1, h: 16, label: 'COMPANY', value: opts.company },
    { x: 0, y: 1, w: 45 * u, h: 10, label: 'PART NO.', value: opts.partNo, bold: true },
    { x: 45 * u, y: 1, w: c1 - 45 * u, h: 10, label: 'MATERIAL', value: opts.material || '—' },
    { x: 0, y: 2, w: 18 * u, h: 10, label: 'QTY', value: String(opts.qty ?? 1) },
    { x: 18 * u, y: 2, w: 22 * u, h: 10, label: 'SCALE', value: scaleLabel(s) },
    { x: 40 * u, y: 2, w: 22 * u, h: 10, label: 'UNITS', value: opts.units === 'in' ? 'inch' : 'mm' },
    { x: 62 * u, y: 2, w: 22 * u, h: 10, label: 'DRAWN', value: opts.drawnBy || '—' },
    { x: 84 * u, y: 2, w: c1 - 84 * u, h: 10, label: 'DATE', value: opts.date },
    { x: c1, y: 3, w: 30 * u, h: 12, label: 'SHEET', value: `${opts.size} · 1/1` },
    { x: c1 + 30 * u, y: 3, w: TBW - c1 - 30 * u, h: 12, label: 'REV', value: opts.rev || '—', bold: true },
  ];
  for (const c of cells) {
    const x = tbx + c.x, y = rows[c.y];
    P.push({ t: 'rect', x, y, w: c.w, h: c.h, sw: W.cell });
    text(x + 1.6, y + 3.2, 1.9, c.label, { color: '#555' });
    const vs = c.big ? 5 : 3.0;
    text(x + 1.6, y + c.h - (c.big ? 3.4 : 2.2), vs, fit(c.value || '', c.w - 3, vs), { bold: c.big || c.bold });
  }
  // Notes cell (row 3, left)
  const ny = rows[3];
  P.push({ t: 'rect', x: tbx, y: ny, w: c1, h: 12, sw: W.cell });
  text(tbx + 1.6, ny + 3.2, 1.9, 'NOTES', { color: '#555' });
  text(tbx + 1.6, ny + 7.2, 2.2, `DIMENSIONS IN ${opts.units === 'in' ? 'INCHES' : 'MILLIMETRES'}. OVERALL SIZES ONLY.`);
  text(tbx + 1.6, ny + 10.4, 2.2, 'DO NOT SCALE DRAWING. GENERATED BY PARTLINE.');
  // Projection symbol cell (rows 1-2, right)
  const px0 = tbx + c1, py0 = rows[1];
  P.push({ t: 'rect', x: px0, y: py0, w: TBW - c1, h: 20, sw: W.cell });
  text(px0 + 1.6, py0 + 3.2, 1.9, third ? 'THIRD ANGLE PROJECTION' : 'FIRST ANGLE PROJECTION', { color: '#555' });
  projectionSymbol(P, px0 + (TBW - c1) / 2, py0 + 12.2, third);

  return { width: SW, height: SH, prims: P, scale: s, scaleLabel: scaleLabel(s) };
}

function arrow(P, x, y, dx, dy) {
  const L = 2.8, Wd = 0.9;
  const bx = x + dx * L, by = y + dy * L;
  P.push({ t: 'poly', pts: [[x, y], [bx - dy * Wd, by + dx * Wd], [bx + dy * Wd, by - dx * Wd]], fill: true });
}

// ISO 128 projection symbol: a truncated cone seen from the side and from one end.
function projectionSymbol(P, cx, cy, third) {
  const big = 4.2, small = 2.4, len = 9;
  const coneX = third ? cx - 9 : cx + 9 - len;
  const circX = third ? cx + 6 : cx - 6;
  const x0 = third ? coneX - len / 2 : coneX;
  const xa = third ? x0 : x0, xb = x0 + len;
  // Large end at the left, small end at the right
  const pts = [[xa, cy - big], [xb, cy - small], [xb, cy + small], [xa, cy + big]];
  P.push({ t: 'poly', pts, fill: false, sw: 0.35 });
  P.push({ t: 'line', x1: xa - 2, y1: cy, x2: xb + 2, y2: cy, w: 0.18, dash: [3, 0.8, 0.6, 0.8] });
  P.push({ t: 'circle', cx: circX, cy, r: big, sw: 0.35 });
  P.push({ t: 'circle', cx: circX, cy, r: small, sw: 0.35 });
  P.push({ t: 'line', x1: circX - big - 1.5, y1: cy, x2: circX + big + 1.5, y2: cy, w: 0.18, dash: [3, 0.8, 0.6, 0.8] });
  P.push({ t: 'line', x1: circX, y1: cy - big - 1.5, x2: circX, y2: cy + big + 1.5, w: 0.18, dash: [3, 0.8, 0.6, 0.8] });
}
