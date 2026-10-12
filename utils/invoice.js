const { escapeHtml } = require('./mailer');

function money(value, currency = 'USD') {
  const amount = Number(value || 0);
  if (currency === 'USD') return `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `${currency} ${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatAddress(address) {
  if (!address) return '';
  return [
    address.recipient,
    address.line1,
    address.line2,
    `${address.city}${address.state ? `, ${address.state}` : ''} ${address.postalCode}`.trim(),
    address.country,
    address.phone,
  ]
    .filter((line) => line && String(line).trim())
    .map((line) => escapeHtml(line))
    .join('<br>');
}

/**
 * Tax invoice as a self-contained print-optimised HTML document. The UI opens it
 * and calls print(), which the browser turns into a PDF, so no headless PDF
 * dependency has to be shipped or kept in sync with the order data.
 */
function renderInvoiceHtml({ order, buyer }) {
  const rows = order.items
    .map(
      (item) => `<tr>
        <td class="desc">
          <strong>${escapeHtml(item.title)}</strong>
          <span class="sub">${escapeHtml(item.artistName || 'Unattributed')}</span>
          <span class="sub">${[item.category, item.medium, item.dimensions, item.year]
            .filter(Boolean)
            .map(escapeHtml)
            .join(' · ')}</span>
          ${item.certificateNumber ? `<span class="sub">COA ${escapeHtml(item.certificateNumber)}</span>` : ''}
        </td>
        <td class="num">${money(item.priceUsd)}</td>
      </tr>`
    )
    .join('');

  const a = order.amounts || {};

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Invoice ${escapeHtml(order.orderNumber)} — Kalivo</title>
<style>
  @page { size: A4; margin: 16mm; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px; background: #f6f5f2; color: #1c1917;
         font-family: "Helvetica Neue", Arial, sans-serif; font-size: 13px; line-height: 1.5; }
  .sheet { max-width: 760px; margin: 0 auto; background: #fff; padding: 40px; border: 1px solid #e2e0da; }
  header { display: flex; justify-content: space-between; align-items: flex-start;
           border-bottom: 2px solid #1c1917; padding-bottom: 18px; margin-bottom: 26px; }
  .brand { font-size: 22px; letter-spacing: .34em; font-weight: 700; }
  .brand small { display: block; font-size: 10px; letter-spacing: .2em; font-weight: 400; color: #78716c; margin-top: 6px; }
  .doc { text-align: right; }
  .doc h1 { margin: 0 0 6px; font-size: 16px; letter-spacing: .18em; text-transform: uppercase; }
  .doc p { margin: 2px 0; color: #57534e; }
  .parties { display: flex; gap: 40px; margin-bottom: 26px; }
  .parties div { flex: 1; }
  .label { font-size: 10px; letter-spacing: .16em; text-transform: uppercase; color: #a8873c; margin-bottom: 6px; font-weight: 700; }
  table { width: 100%; border-collapse: collapse; }
  thead th { text-align: left; font-size: 10px; letter-spacing: .14em; text-transform: uppercase;
             border-bottom: 1px solid #d6d3d1; padding: 8px 0; }
  thead th.num { text-align: right; }
  tbody td { padding: 14px 0; border-bottom: 1px solid #f0efec; vertical-align: top; }
  .desc strong { display: block; font-size: 14px; }
  .desc .sub { display: block; color: #78716c; font-size: 11px; }
  .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
  tfoot td { padding: 5px 0; }
  tfoot tr.total td { border-top: 2px solid #1c1917; padding-top: 12px; margin-top: 8px; font-size: 15px; font-weight: 700; }
  .meta { display: flex; flex-wrap: wrap; gap: 28px; margin: 28px 0; padding: 16px; background: #faf9f7; border: 1px solid #eeebe6; }
  .meta div { font-size: 12px; }
  footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #e2e0da; color: #78716c; font-size: 11px; }
  .actions { max-width: 760px; margin: 0 auto 16px; text-align: right; }
  .actions button { font: inherit; font-weight: 700; letter-spacing: .08em; padding: 10px 20px; cursor: pointer;
                    background: #1c1917; color: #fff; border: 0; }
  @media print { body { background: #fff; padding: 0; } .sheet { border: 0; padding: 0; } .actions { display: none; } }
</style>
</head>
<body>
  <div class="actions"><button onclick="window.print()">Print / Save as PDF</button></div>
  <div class="sheet">
    <header>
      <div class="brand">KALIVO<small>Curated Fine Art</small></div>
      <div class="doc">
        <h1>Tax Invoice</h1>
        <p><strong>${escapeHtml(order.orderNumber)}</strong></p>
        <p>${formatDate(order.createdAt)}</p>
      </div>
    </header>

    <div class="parties">
      <div>
        <div class="label">Billed to</div>
        <strong>${escapeHtml(buyer?.name || '')}</strong><br>
        ${escapeHtml(buyer?.email || '')}<br>
        ${formatAddress(order.shippingAddress)}
      </div>
      <div>
        <div class="label">Order status</div>
        ${escapeHtml(String(order.status).replace(/_/g, ' '))}<br>
        ${order.tracking?.carrier ? `Shipped via ${escapeHtml(order.tracking.carrier)}<br>` : ''}
        ${order.tracking?.awb ? `AWB ${escapeHtml(order.tracking.awb)}<br>` : ''}
        ${order.payment?.paidAt ? `Paid ${formatDate(order.payment.paidAt)}` : 'Payment pending'}
      </div>
    </div>

    <table>
      <thead>
        <tr><th>Description</th><th class="num">Amount (USD)</th></tr>
      </thead>
      <tbody>${rows}</tbody>
      <tfoot>
        <tr><td class="num">Subtotal</td><td class="num">${money(a.subtotalUsd)}</td></tr>
        ${Number(a.discountUsd) ? `<tr><td class="num">Negotiated discount</td><td class="num">−${money(a.discountUsd)}</td></tr>` : ''}
        <tr><td class="num">Shipping (insured)</td><td class="num">${money(a.shippingUsd)}</td></tr>
        <tr><td class="num">Tax</td><td class="num">${money(a.taxUsd)}</td></tr>
        <tr class="total"><td class="num">Total</td><td class="num">${money(a.totalUsd)}</td></tr>
      </tfoot>
    </table>

    <div class="meta">
      <div><span class="label">Charged</span><br>${escapeHtml(a.currency || 'INR')} ${Number(a.chargeMinor ? (a.chargeMinor / 100).toFixed(2) : '0.00')}${a.fxRate ? ` @ ${escapeHtml(a.fxRate)}` : ''}</div>
      <div><span class="label">Gateway reference</span><br>${escapeHtml(order.payment?.gatewayPaymentId || order.payment?.gatewayOrderId || 'Pending')}</div>
      <div><span class="label">Return window</span><br>14 days from delivery</div>
    </div>

    <footer>
      Every piece is sold as a unique original with the certificate of authenticity referenced above.
      This invoice is computer generated and valid without a signature.
    </footer>
  </div>
</body>
</html>`;
}

module.exports = { renderInvoiceHtml };
