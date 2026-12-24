// The quote as a PDF, for printing or for whoever signs it off.
import { jsPDF } from 'jspdf';

export function quotePDF(q, pub, { amount, label, day }) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const W = 210, M = 16;
  const amt = (v) => (v == null ? 'On request' : amount(v, q.currency, true));
  const grey = () => doc.setTextColor(105);
  const ink = () => doc.setTextColor(27, 36, 48);
  const bold = (on) => doc.setFont('helvetica', on ? 'bold' : 'normal');
  ink(); bold(true); doc.setFontSize(19);
  doc.text(q.answered ? 'Quote' : 'Quote request', M, 23);
  doc.setFontSize(12); doc.text(pub.store_name, W - M, 21, { align: 'right' });
  bold(false); doc.setFontSize(9.5); grey();
  doc.text(`${q.number}   ${day(q.answered_at || q.created_at)}   ${label}`, M, 29.5);
  if (pub.contact) doc.text(doc.splitTextToSize(pub.contact, 100), W - M, 27, { align: 'right' });
  doc.setDrawColor(210); doc.line(M, 35, W - M, 35);
  const block = (x, title, rows) => {
    doc.setFontSize(8.5); grey(); doc.text(title, x, 42); ink(); doc.setFontSize(10);
    rows.filter(Boolean).forEach((t, i) => doc.text(doc.splitTextToSize(String(t), 84)[0], x, 48 + i * 5));
    return rows.filter(Boolean).length;
  };
  const n = Math.max(
    block(M, 'For', [q.company, q.contact_name, q.email, q.phone]),
    q.answered ? block(112, 'Dates', [q.ship_by && `Ships by ${day(q.ship_by)}`, q.valid_until && `Can be accepted until ${day(q.valid_until)}`]) : 0,
  );
  let y = 48 + n * 5 + 8;
  const head = () => {
    doc.setFillColor(244, 241, 236); doc.rect(M, y - 5.5, W - 2 * M, 8.5, 'F');
    doc.setFontSize(8.5); grey();
    doc.text('Part number', M + 2, y); doc.text('Part', M + 32, y);
    doc.text('Quantity', M + 116, y, { align: 'right' }); doc.text('Each', M + 144, y, { align: 'right' }); doc.text('Total', W - M - 2, y, { align: 'right' });
    ink(); doc.setFontSize(9.5); y += 9;
  };
  head();
  let machine = '';
  for (const ln of q.lines) {
    if (y > 258) { doc.addPage(); y = 24; head(); }
    if (ln.product_name !== machine) {
      machine = ln.product_name; bold(true); doc.text(doc.splitTextToSize(machine, 170)[0], M + 2, y); bold(false); y += 6;
    }
    const no = doc.splitTextToSize(ln.part_no, 28);
    const name = doc.splitTextToSize(`${ln.name}${ln.material ? `, ${ln.material}` : ''}`, 66);
    doc.text(no, M + 2, y); doc.text(name, M + 32, y);
    doc.text(ln.qty.toLocaleString('en-US'), M + 116, y, { align: 'right' });
    doc.text(amt(ln.unit_price), M + 144, y, { align: 'right' });
    doc.text(amt(ln.line_total), W - M - 2, y, { align: 'right' });
    y += Math.max(no.length, name.length) * 4.6 + 3.4;
    doc.setDrawColor(230); doc.line(M, y - 4, W - M, y - 4);
  }
  if (y > 240) { doc.addPage(); y = 24; }
  y += 4;
  const sum = (t, v, b) => { bold(b); doc.setFontSize(b ? 12 : 10); doc.text(t, M + 116, y); doc.text(amt(v), W - M - 2, y, { align: 'right' }); y += 6.5; };
  sum('Parts', q.subtotal);
  if (q.answered) sum('Delivery', q.delivery_cost);
  sum('Total', q.total, true);
  bold(false); doc.setFontSize(8.5); grey();
  doc.text(q.answered ? 'Before tax.' : 'Before tax and delivery. This is a request, not a quote yet: the store still has to answer it.', M, y);
  y += 8;
  for (const [title, text] of [['Message from the buyer', q.notes], [`Message from ${pub.store_name}`, q.owner_note]]) {
    if (!text) continue;
    const rows = doc.splitTextToSize(text, W - 2 * M);
    if (y + rows.length * 4.6 > 280) { doc.addPage(); y = 24; }
    grey(); doc.setFontSize(8.5); doc.text(title, M, y); ink(); doc.setFontSize(9.5); doc.text(rows, M, y + 5);
    y += rows.length * 4.6 + 10;
  }
  return doc;
}
