// Sheet primitives -> SVG (millimetre units).
const f = (n) => (Math.round(n * 1000) / 1000).toString();
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function sheetToSVG(sheet) {
  const { width, height, prims } = sheet;
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="0 0 ${width} ${height}" font-family="Inter, Helvetica, Arial, sans-serif" stroke-linecap="round" stroke-linejoin="round">`);
  out.push(`<rect x="0" y="0" width="${width}" height="${height}" fill="#fff"/>`);
  for (const p of prims) {
    if (p.t === 'line') {
      out.push(`<line x1="${f(p.x1)}" y1="${f(p.y1)}" x2="${f(p.x2)}" y2="${f(p.y2)}" stroke="#000" stroke-width="${p.w}"${p.dash ? ` stroke-dasharray="${p.dash.join(' ')}" stroke-linecap="butt"` : ''}/>`);
    } else if (p.t === 'lines') {
      let d = '';
      const s = p.segs;
      for (let i = 0; i < s.length; i += 4) d += `M${f(s[i])} ${f(s[i + 1])}L${f(s[i + 2])} ${f(s[i + 3])}`;
      if (d) out.push(`<path d="${d}" fill="none" stroke="#000" stroke-width="${p.w}"${p.dash ? ` stroke-dasharray="${p.dash.join(' ')}" stroke-linecap="butt"` : ''}/>`);
    } else if (p.t === 'rect') {
      out.push(`<rect x="${f(p.x)}" y="${f(p.y)}" width="${f(p.w)}" height="${f(p.h)}" fill="${p.fill || 'none'}" stroke="#000" stroke-width="${p.sw}"/>`);
    } else if (p.t === 'circle') {
      out.push(`<circle cx="${f(p.cx)}" cy="${f(p.cy)}" r="${f(p.r)}" fill="none" stroke="#000" stroke-width="${p.sw}"/>`);
    } else if (p.t === 'poly') {
      const pts = p.pts.map((q) => `${f(q[0])},${f(q[1])}`).join(' ');
      out.push(p.fill ? `<polygon points="${pts}" fill="#000"/>` : `<polygon points="${pts}" fill="none" stroke="#000" stroke-width="${p.sw}"/>`);
    } else if (p.t === 'text') {
      const tr = p.rot ? ` transform="rotate(${p.rot} ${f(p.x)} ${f(p.y)})"` : '';
      out.push(`<text x="${f(p.x)}" y="${f(p.y)}" font-size="${p.s}" text-anchor="${p.anchor}" fill="${p.color}"${p.bold ? ' font-weight="600"' : ''}${tr}>${esc(p.text)}</text>`);
    }
  }
  out.push('</svg>');
  return out.join('\n');
}
