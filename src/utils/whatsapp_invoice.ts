import { clockOf } from '@shared/clock';
import { creditWords, taxLine } from '@shared/market';
import { formatMoney } from '@shared/money';
import type { IOrder } from '../models/order';
import { getMarket } from '../middlewares/tenant_context';
import money from './money';

/** Generate a simple, dependency-free, printable PDF from the immutable order snapshot. */
function printable(value: unknown): string {
  return String(value ?? '').replace(/[^\x20-\x7e]/g, '?');
}
function pdfEscape(value: string): string {
  return printable(value).replace(/[\\()]/g, '\\$&');
}
function invoiceDate(value: Date | string | undefined): string {
  const date = value ? new Date(value) : null;
  if (!date || !Number.isFinite(date.getTime())) return 'Date unavailable';
  const { timeZone, hour12 } = getMarket();
  return clockOf(timeZone, 'en-GB', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12,
  }).format(date);
}
/** The PDF's built-in font has plain letters only, so £12.50 is written GBP 12.50 in it. */
const pdfMoney = (amount: number) => {
  const market = getMarket();
  return formatMoney(amount, /^[\x20-\x7e]+$/.test(market.sign) ? market : { ...market, sign: market.currency });
};
function paymentLine(order: IOrder, money: (amount: number) => string): string {
  if (order.payments?.length) return order.payments.map(part => `${part.method === 'khata' ? creditWords('khata', getMarket()) : getMarket().paymentLabels[part.method]}: ${money(part.amount)}`).join(', ');
  if (order.paymentStatus === 'unpaid') return 'Payment: Not paid yet';
  if (order.paymentStatus === 'khata') return creditWords('Payment: Added to customer account (Khata)', getMarket());
  if (order.paymentStatus === 'paid') return 'Payment: Paid' + (order.paymentMethod ? ' via ' + getMarket().paymentLabels[order.paymentMethod] : '');
  return 'Payment: ' + String(order.paymentStatus || 'Not recorded');
}
function wrap(value: string, columns = 75): string[] {
  const words = printable(value).split(/\s+/);
  const result: string[] = [];
  let current = '';
  for (const word of words) {
    if (current && current.length + 1 + word.length > columns) { result.push(current); current = ''; }
    let rest = word;
    while (rest.length > columns) { if (current) { result.push(current); current = ''; } result.push(rest.slice(0, columns)); rest = rest.slice(columns); }
    current += (current ? ' ' : '') + rest;
  }
  if (current) result.push(current);
  return result;
}
export function invoiceLines(order: IOrder, restaurant: string, address?: string): string[] {
  const lines = [
    restaurant, ...(address ? [address] : []), '',
    'Order #' + order.dailyToken, 'Date: ' + invoiceDate(order.createdAt),
    '----------------------------------------------',
    ...order.items.flatMap((item) => [
      item.qty + ' x ' + item.name + (item.sizeName ? ' (' + item.sizeName + ')' : ''),
      '  ' + item.qty + ' x ' + pdfMoney(item.price) + ' = ' + pdfMoney(item.qty * item.price),
    ]),
    '----------------------------------------------',
    'Subtotal: ' + pdfMoney(order.subtotal),
    ...(order.discount ? ['Discount: ' + pdfMoney(order.discount)] : []),
    ...(order.tax ? [taxLine(order.taxRate, getMarket(), order.taxIncluded) + ': ' + pdfMoney(order.tax)] : []),
    ...(order.deliveryFee ? ['Delivery: ' + pdfMoney(order.deliveryFee)] : []),
    'TOTAL: ' + pdfMoney(order.total),
    paymentLine(order, pdfMoney),
  ];
  return lines.flatMap((line) => wrap(line));
}
export function invoiceMessage(order: IOrder, restaurant: string): string {
  const items = order.items.map((item) =>
    item.qty + ' x ' + item.name + ': ' + money(item.qty * item.price) + ' (' + money(item.price) + ' each)');
  return [restaurant, 'Order #' + order.dailyToken, 'Date: ' + invoiceDate(order.createdAt), ...items,
    'Total: ' + money(order.total), paymentLine(order, money)].join('\n');
}
export function invoicePdf(order: IOrder, restaurant: string, address?: string): Uint8Array {
  const lines = invoiceLines(order, restaurant, address);
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += 49) pages.push(lines.slice(i, i + 49));
  if (!pages.length) pages.push([]);
  const objects: string[] = [''];
  const add = (value: string) => { objects.push(value); return objects.length - 1; };
  const catalog = add('');
  const pagesId = add('');
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>');
  const ids: number[] = [];
  for (const pageLines of pages) {
    const stream = ['BT', '/F1 10 Tf', '14 TL', '50 790 Td',
      ...pageLines.flatMap((line) => ['(' + pdfEscape(line) + ') Tj', 'T*']), 'ET'].join('\n');
    const content = add('<< /Length ' + Buffer.byteLength(stream, 'ascii') + ' >>\nstream\n' + stream + '\nendstream');
    const page = add('<< /Type /Page /Parent ' + pagesId + ' 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ' + font + ' 0 R >> >> /Contents ' + content + ' 0 R >>');
    ids.push(page);
  }
  objects[catalog] = '<< /Type /Catalog /Pages ' + pagesId + ' 0 R >>';
  objects[pagesId] = '<< /Type /Pages /Kids [' + ids.map((id) => id + ' 0 R').join(' ') + '] /Count ' + ids.length + ' >>';
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let id = 1; id < objects.length; id++) {
    offsets[id] = Buffer.byteLength(pdf, 'ascii');
    pdf += id + ' 0 obj\n' + objects[id] + '\nendobj\n';
  }
  const xref = Buffer.byteLength(pdf, 'ascii');
  pdf += 'xref\n0 ' + objects.length + '\n0000000000 65535 f \n';
  for (let id = 1; id < objects.length; id++) pdf += String(offsets[id]).padStart(10, '0') + ' 00000 n \n';
  pdf += 'trailer\n<< /Size ' + objects.length + ' /Root ' + catalog + ' 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return new Uint8Array(Buffer.from(pdf, 'ascii'));
}
