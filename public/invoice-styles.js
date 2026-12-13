'use strict';
/* Invoice / estimate print styles. Each style turns the same invoice data into a printable page.
   Pages flow onto extra sheets for long invoices: every sheet keeps its padding (box-decoration-break). */
(function () {
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => (Number(n) < 0 ? '−' : '') + '$' + Math.abs(Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const lines = arr => arr.filter(Boolean).map(esc).join('<br>');
  const join = (arr, sep = ' · ') => arr.filter(Boolean).map(esc).join(sep);

  const BASE = `
  :where(.inv){background:#fff;color:#16181D}
  .inv{width:816px;box-sizing:border-box;margin:0 auto;-webkit-print-color-adjust:exact;print-color-adjust:exact;-webkit-box-decoration-break:clone;box-decoration-break:clone;font-size:13px;line-height:1.45;position:relative;overflow:hidden}
  .inv table{width:100%;border-collapse:collapse}
  .inv .lgroup{margin-top:18px;break-inside:auto}
  .inv .lgroup:first-child{margin-top:0}
  .inv .lgh{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin:0 0 6px;break-after:avoid}
  .inv .lgt{font-weight:800;font-size:12px;letter-spacing:.1em;text-transform:uppercase}
  .inv .lgn{font-size:11.5px;opacity:.6}
  .inv .items thead{display:table-header-group}
  .inv .items tfoot{display:table-row-group}
  .inv .items .lgtot td{font-weight:700;padding-top:8px!important;padding-bottom:8px!important;border-top:1.5px solid currentColor;border-bottom:0;border-left:0!important;border-right:0!important;border-radius:0!important;background:transparent!important;box-shadow:none!important}
  .inv .items .pno{font-size:12px;opacity:.8;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
  .inv .items .per{font-size:.82em;opacity:.65;margin-left:1px}
  .inv .ttag{display:inline-block;font-size:10px;font-weight:800;letter-spacing:.06em;text-transform:uppercase;padding:2px 6px;border-radius:4px;border:1px solid currentColor;opacity:.85}
  .inv th{font-weight:600;color:inherit;white-space:nowrap}
  .inv .r{text-align:right}.inv .nw{white-space:nowrap}
  .inv .sub{font-size:12px;opacity:.72;margin-top:2px}
  .inv .logo{display:block;object-fit:contain;object-position:left center}
  .inv .avoid{break-inside:avoid;page-break-inside:avoid}
  .inv tr{break-inside:avoid;page-break-inside:avoid}
  .inv .photos{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
  .inv .photos img{width:100%;height:150px;object-fit:cover;border-radius:4px;display:block}
  .inv .photos figure{margin:0;break-inside:avoid}
  .inv .photos figcaption{font-size:12px;opacity:.75;margin-top:3px}
  .inv .dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px;vertical-align:baseline}
  .inv .sig{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:40px;margin-top:28px;font-size:12px}
  .inv .sig div>div{border-bottom:1px solid currentColor;height:30px;margin-bottom:4px;opacity:.8}
  @media print{.inv{width:auto;margin:0}}`;

  /* ---------- shared pieces (styles theme them with CSS) ---------- */
  // nameNextToIt: the style already prints the shop name beside the logo, so with no logo show nothing (not the name twice).
  function logo(d, w, h, fallbackCls, nameNextToIt) {
    if (!d.shop.logo && nameNextToIt) return '';
    return d.shop.logo
      ? `<img class="logo" src="${esc(d.shop.logo)}" alt="${esc(d.shop.name)} logo" style="width:${w}px;height:${h}px">`
      : `<div class="${fallbackCls || ''}" style="font-weight:800;font-size:22px;letter-spacing:.02em">${esc(d.shop.name)}</div>`;
  }
  const shopLines = d => [d.shop.address, join([d.shop.phone, d.shop.email]), d.shop.website, d.shop.tax_number ? `${d.shop.tax_number_label || 'Tax #'} ${d.shop.tax_number}` : ''];
  const vehLines = d => d.vehicle ? [d.vehicle.vin && `VIN ${d.vehicle.vin}`, d.vehicle.plate && `Plate ${d.vehicle.plate}`, d.vehicle.odo] : [];
  const custLines = d => [d.customer.company, d.customer.email, d.customer.phone, d.customer.address];

  // Lines are grouped into Services, Labour, Parts and Shop supplies & fees, each with its own column
  // headings and subtotal, so a customer can see at a glance what was parts and what was labour.
  // (Setting "invoice_layout" = 'list' keeps the order they were entered, with a type label on every line.)
  const GROUPS = [
    { type: 'service', title: 'Services', cols: ['Service', '', 'Qty', 'Price', 'Amount'] },
    { type: 'labor', title: null, cols: ['Work performed', '', 'Hours', 'Rate', 'Amount'] },
    { type: 'part', title: 'Parts', cols: ['Part', 'Part #', 'Qty', 'Price', 'Amount'] },
    { type: 'fee', title: 'Shop supplies & fees', cols: ['Description', '', 'Qty', 'Price', 'Amount'] }
  ];
  const fmtQty = (n, type) => { const v = Number(n) || 0; return type === 'labor' ? v.toFixed(v * 10 % 1 ? 2 : 1) : String(Math.round(v * 100) / 100); };
  function itemsTable(d, cls = '') {
    if (!d.items.length) return `<table class="items ${cls}"><tbody><tr><td style="opacity:.6">No items</td></tr></tbody></table>`;
    if (d.layout === 'list') {
      return `<table class="items ${cls}"><thead><tr><th style="text-align:left;width:76px">Type</th><th style="text-align:left">${d.words.item}</th><th class="r" style="width:64px">Qty / hrs</th><th class="r" style="width:96px">Price</th><th class="r" style="width:104px">Amount</th></tr></thead><tbody>
        ${d.items.map(it => `<tr><td><span class="ttag t-${it.type}">${esc(it.typeLabel)}</span></td><td><span class="desc">${esc(it.description || '—')}</span>${it.part_no ? `<div class="sub">${it.type === 'part' ? 'Part # ' : ''}${esc(it.part_no)}</div>` : ''}</td><td class="r">${fmtQty(it.qty, it.type)}</td><td class="r nw">${money(it.rate)}${it.type === 'labor' ? '<span class="per">/hr</span>' : ''}</td><td class="r nw amt">${money(it.amount)}</td></tr>`).join('')}
      </tbody></table>`;
    }
    const groups = GROUPS.map(g => ({ ...g, title: g.title || d.words.labour, items: d.items.filter(i => (i.type === 'labor' || i.type === 'fee' || i.type === 'service' ? i.type : 'part') === g.type) })).filter(g => g.items.length);
    return groups.map(g => {
      const total = g.items.reduce((a, i) => a + (Number(i.amount) || 0), 0);
      const hasNo = g.type === 'part' && g.items.some(i => i.part_no);
      const cols = g.cols.map((c, n) => n === 1 && !hasNo ? null : c);
      const hours = g.type === 'labor' ? g.items.reduce((a, i) => a + (Number(i.qty) || 0), 0) : 0;
      return `<section class="lgroup lg-${g.type}">
        <div class="lgh"><span class="lgt">${esc(g.title)}</span><span class="lgn">${g.type === 'labor' ? `${fmtQty(hours, 'labor')} hrs` : `${g.items.length} ${g.items.length === 1 ? 'item' : 'items'}`}</span></div>
        <table class="items ${cls}"><thead><tr>
          <th style="text-align:left"${cols[1] === null ? '' : ''}>${esc(cols[0])}</th>${cols[1] === null ? '' : `<th style="text-align:left;width:120px">${esc(cols[1])}</th>`}
          <th class="r" style="width:64px">${esc(cols[2])}</th><th class="r" style="width:104px">${esc(cols[3])}</th><th class="r" style="width:104px">${esc(cols[4])}</th></tr></thead><tbody>
          ${g.items.map(it => `<tr><td><span class="desc">${esc(it.description || '—')}</span>${g.type === 'service' && it.part_no ? `<div class="sub">Includes: ${esc(it.part_no)}</div>` : g.type !== 'part' && it.part_no ? `<div class="sub">${esc(it.part_no)}</div>` : ''}</td>${cols[1] === null ? '' : `<td class="pno">${esc(it.part_no || '')}</td>`}
            <td class="r">${fmtQty(it.qty, g.type)}</td><td class="r nw">${money(it.rate)}${g.type === 'labor' ? '<span class="per">/hr</span>' : ''}</td><td class="r nw amt">${money(it.amount)}</td></tr>`).join('')}
          </tbody><tfoot><tr class="lgtot"><td colspan="${cols[1] === null ? 3 : 4}" class="r">${esc(g.title)} total</td><td class="r nw">${money(total)}</td></tr></tfoot></table>
      </section>`;
    }).join('');
  }
  function totalRows(d) {
    const t = d.totals;
    return [
      ...(d.showBreakdown || d.layout !== 'list' ? [...(t.services ? [['Services', t.services]] : []), ...(t.labor ? [[d.words.labour, t.labor]] : []), ...(t.parts ? [['Parts', t.parts]] : []), ...(t.fees ? [['Shop supplies & fees', t.fees]] : [])] : []),
      ['Subtotal', t.subtotal], ...t.taxLines.map(x => [x.label, x.amount])
    ].map(([k, v]) => `<div class="trow"><span>${esc(k)}</span><span class="nw">${money(v)}</span></div>`).join('');
  }
  function afterTotal(d) {
    if (d.doc.isEstimate) return '';
    return `${d.totals.paid ? `<div class="trow"><span>Paid</span><span class="nw">${money(-d.totals.paid)}</span></div>` : ''}
      <div class="trow bal"><span>Balance due</span><span class="nw">${money(d.totals.balance)}</span></div>`;
  }
  function payments(d) {
    if (!d.payments.length) return '';
    return d.payments.map(p => `<div>${esc(p.date)} · ${esc(p.method)}${p.note ? ` (${esc(p.note)})` : ''} · ${money(p.amount)}</div>`).join('');
  }
  function extras(d, headCls = 'h') {
    const out = [];
    if (d.inspection) {
      const c = d.inspection.counts;
      out.push(`<section class="avoid xsec"><div class="${headCls}">Vehicle inspection</div>
        <div style="display:flex;gap:18px;flex-wrap:wrap;margin:6px 0"><span><span class="dot" style="background:#15803D"></span>${c.good} good</span><span><span class="dot" style="background:#D97706"></span>${c.soon} attention soon</span><span><span class="dot" style="background:#B91C1C"></span>${c.now} needs attention now</span></div>
        ${d.inspection.flagged.length ? `<table class="insp">${d.inspection.flagged.map(x => `<tr><td style="width:18px"><span class="dot" style="background:${x.status === 'now' ? '#B91C1C' : '#D97706'}"></span></td><td>${esc(x.section)} — ${esc(x.name)}</td><td style="opacity:.75">${esc(x.note || '')}</td></tr>`).join('')}</table>` : '<div style="opacity:.75">Everything checked is in good shape.</div>'}
      </section>`);
    }
    if (d.photos.length) out.push(`<section class="xsec ${d.photos.length <= 3 ? 'avoid' : ''}"><div class="${headCls}" style="break-after:avoid">Photos</div><div class="photos">${d.photos.map(p => `<figure><img src="${esc(p.src)}" alt="${esc(p.caption || 'Repair photo')}">${p.caption ? `<figcaption>${esc(p.caption)}</figcaption>` : ''}</figure>`).join('')}</div></section>`);
    if (d.shop.warranty) out.push(`<section class="avoid xsec"><div class="${headCls}">Warranty</div><div style="white-space:pre-line;opacity:.85">${esc(d.shop.warranty)}</div></section>`);
    return out.join('');
  }
  const signature = d => `<div class="sig avoid"><div><div></div>${d.doc.isEstimate ? 'Customer approval signature' : 'Customer signature'}</div><div><div></div>Date</div></div>`;
  const notesBlock = d => d.notes ? `<div style="white-space:pre-line">${esc(d.notes)}</div>` : '';

  /* ---------- 1. Classic ---------- */
  function classic(d) {
    return `<style>
      .inv-classic{font-family:Inter,Helvetica,Arial,sans-serif;padding:52px 60px 44px}
      .inv-classic .lbl,.inv-classic .h{font-size:11px;font-weight:600;color:#6B7280;text-transform:uppercase;letter-spacing:.06em;margin-bottom:4px}
      .inv-classic .items thead tr{background:#16181D;color:#fff}.inv-classic .items th,.inv-classic .items td{padding:10px 12px;vertical-align:top}
      .inv-classic .items tbody tr{border-bottom:1px solid #E5E7EB}.inv-classic .items tbody tr:nth-child(even){background:#F9FAFB}
      .inv-classic .trow{display:flex;justify-content:space-between;padding:3px 0}.inv-classic .trow span:first-child{color:#4B5563}
      .inv-classic .grand{display:flex;justify-content:space-between;border-top:2px solid #16181D;margin-top:6px;padding-top:9px;font-size:18px;font-weight:700}
      .inv-classic .bal{background:#F3F4F6;padding:7px 10px;font-weight:700;margin-top:4px}.inv-classic .bal span:first-child{color:#16181D}
      .inv-classic .xsec{margin-top:22px}.inv-classic .insp td{padding:4px 6px;border-bottom:1px solid #EEE}
    </style>
    <article class="inv inv-classic">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:24px">
        <div style="display:flex;gap:18px;align-items:center">${logo(d, 200, 70, '', true)}
          <div style="font-size:12px;color:#374151;line-height:1.55"><div style="font-weight:700;color:#16181D;font-size:14px">${esc(d.shop.name)}</div>${lines(shopLines(d))}</div></div>
        <div style="text-align:right"><div style="font-size:30px;font-weight:700;letter-spacing:.04em;color:#C8141C">${d.doc.type}</div><div style="font-size:14px;font-weight:600">#${esc(d.doc.number)}</div></div>
      </div>
      <div style="height:3px;background:#16181D;position:relative;margin:20px 0"><div style="position:absolute;left:0;top:0;width:160px;height:3px;background:#C8141C"></div></div>
      <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:24px;line-height:1.6">
        <div><div class="lbl">Bill to</div><div style="font-weight:600">${esc(d.customer.name)}</div>${lines(custLines(d))}</div>
        <div><div class="lbl">Vehicle</div>${d.vehicle ? `<div style="font-weight:600">${esc(d.vehicle.label)}</div>${lines(vehLines(d))}` : '—'}</div>
        <div><div class="lbl">${d.doc.isEstimate ? 'Estimate' : 'Invoice'} details</div>
          <div style="display:grid;grid-template-columns:auto 1fr;column-gap:12px"><span style="color:#4B5563">Date</span><span class="r">${esc(d.doc.date)}</span>${d.tech ? `<span style="color:#4B5563">Technician</span><span class="r">${esc(d.tech)}</span>` : ''}<span style="color:#4B5563">Status</span><span class="r" style="font-weight:600;color:${d.doc.statusColor}">${esc(d.doc.statusText)}</span></div></div>
      </div>
      ${d.concern ? `<div style="margin-top:18px"><span class="lbl">Concern&nbsp;</span> ${esc(d.concern)}</div>` : ''}
      <div style="margin-top:20px">${itemsTable(d)}</div>
      <div class="avoid" style="display:flex;justify-content:space-between;gap:32px;margin-top:18px">
        <div style="flex:1;line-height:1.6">${d.payments.length ? `<div class="lbl">Payments</div>${payments(d)}` : ''}${d.notes ? `<div class="lbl" style="margin-top:14px">Notes</div>${notesBlock(d)}` : ''}</div>
        <div style="width:280px">${totalRows(d)}<div class="grand"><span>Total</span><span class="nw">${money(d.totals.total)}</span></div>${afterTotal(d)}</div>
      </div>
      ${extras(d)}${d.doc.isEstimate ? signature(d) : ''}
      <div style="margin-top:30px;display:flex;justify-content:space-between;border-top:1px solid #E5E7EB;padding-top:14px;font-size:12px;color:#4B5563"><span>${esc(d.shop.footer)}</span><span>${d.doc.type === 'INVOICE' ? 'Invoice' : 'Estimate'} #${esc(d.doc.number)}</span></div>
    </article>`;
  }

  /* ---------- 2. Bold header ---------- */
  function boldHeader(d) {
    return `<style>
      .inv-bold{font-family:Barlow,Helvetica,Arial,sans-serif;font-size:14px;padding:0 0 36px}
      .inv-bold .cond{font-family:'Barlow Condensed',sans-serif}
      .inv-bold .h,.inv-bold .sech{font-family:'Barlow Condensed',sans-serif;font-weight:700;font-size:16px;letter-spacing:.06em;color:#D7141D;border-bottom:2px solid #111214;padding-bottom:4px;margin-bottom:8px;text-transform:uppercase}
      .inv-bold .items thead tr{border-bottom:2px solid #111214}.inv-bold .items th{font-family:'Barlow Condensed',sans-serif;font-size:15px;letter-spacing:.06em;text-transform:uppercase;padding:8px 0}
      .inv-bold .items td{padding:11px 0;border-bottom:1px solid #E5E7EB;vertical-align:top}.inv-bold .items .desc,.inv-bold .amt{font-weight:600}
      .inv-bold .trow{display:flex;justify-content:space-between;padding:3px 0}.inv-bold .trow span:first-child{color:#4B5563}
      .inv-bold .bal{font-weight:700;padding-top:8px}.inv-bold .bal span:first-child{color:#111}
      .inv-bold .xsec{margin-top:22px}.inv-bold .insp td{padding:4px 6px;border-bottom:1px solid #EEE}
    </style>
    <article class="inv inv-bold">
      <div style="background:#111214;color:#fff;padding:38px 56px 34px;position:relative;display:flex;justify-content:space-between;align-items:center;gap:24px;overflow:hidden">
        <div style="position:absolute;right:0;top:0;bottom:0;width:300px;background:#D7141D;clip-path:polygon(38% 0,100% 0,100% 100%,0 100%)"></div>
        <div style="position:absolute;right:250px;top:0;bottom:0;width:40px;background:#fff;clip-path:polygon(70% 0,100% 0,30% 100%,0 100%);opacity:.9"></div>
        <div style="display:flex;gap:20px;align-items:center;position:relative">
          ${d.shop.logo ? `<div style="background:#fff;border-radius:10px;padding:7px 10px">${logo(d, 170, 52)}</div>` : ''}
          <div style="line-height:1.5;font-size:13px;color:#D1D5DB"><div class="cond" style="font-weight:700;font-size:20px;color:#fff;letter-spacing:.04em">${esc(d.shop.name.toUpperCase())}</div>${lines([d.shop.address, join([d.shop.phone, d.shop.tax_number ? `${d.shop.tax_number_label || 'Tax #'} ${d.shop.tax_number}` : ''])])}</div>
        </div>
        <div style="position:relative;text-align:right"><div class="cond" style="font-weight:800;font-size:44px;line-height:1;letter-spacing:.03em">${d.doc.type}</div><div style="font-size:16px;font-weight:600;margin-top:4px">#${esc(d.doc.number)}</div></div>
      </div>
      <div style="padding:30px 56px 0">
        <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border:1px solid #E5E7EB;border-radius:8px">
          ${[['Date', d.doc.date], [d.doc.isEstimate ? 'Valid for' : 'Due', d.doc.isEstimate ? '30 days' : 'On receipt'], ['Amount', money(d.totals.total)]].map(([k, v]) => `<div style="padding:12px 16px;border-right:1px solid #E5E7EB"><div style="font-size:12px;color:#6B7280;font-weight:600;text-transform:uppercase;letter-spacing:.08em">${k}</div><div style="font-weight:600;margin-top:2px">${esc(v)}</div></div>`).join('')}
          <div style="padding:12px 16px"><div style="font-size:12px;color:#6B7280;font-weight:600;text-transform:uppercase;letter-spacing:.08em">Status</div><div style="margin-top:3px"><span style="background:${d.doc.statusBg};color:${d.doc.statusColor};font-weight:700;padding:2px 10px;border-radius:99px;font-size:13px">${esc(d.doc.statusText.toUpperCase())}</span></div></div>
        </div>
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px;line-height:1.6;margin-top:24px">
          <div><div class="sech">Customer</div><div style="font-weight:600">${esc(d.customer.name)}</div>${lines(custLines(d))}</div>
          <div><div class="sech">Vehicle</div>${d.vehicle ? `<div style="font-weight:600">${esc(d.vehicle.label)}</div>${lines(vehLines(d))}` : '—'}</div>
        </div>
        ${d.concern ? `<div style="margin-top:16px"><b>Concern:</b> ${esc(d.concern)}</div>` : ''}
        <div style="margin-top:22px">${itemsTable(d)}</div>
        <div class="avoid" style="display:flex;justify-content:space-between;align-items:flex-start;gap:32px;margin-top:18px">
          <div style="flex:1;line-height:1.6;font-size:13px">${d.payments.length ? `<div style="font-weight:700">Payments</div>${payments(d)}` : ''}${d.notes ? `<div style="margin-top:12px;color:#374151">${notesBlock(d)}</div>` : ''}</div>
          <div style="width:290px">${totalRows(d)}
            <div style="display:flex;justify-content:space-between;align-items:center;background:#111214;color:#fff;padding:14px 16px;border-radius:6px;position:relative;overflow:hidden;margin-top:8px"><div style="position:absolute;left:0;top:0;bottom:0;width:8px;background:#D7141D"></div><span class="cond" style="font-weight:700;font-size:18px;letter-spacing:.06em">${d.doc.paid ? 'TOTAL PAID' : 'TOTAL'}</span><span style="font-size:24px;font-weight:700">${money(d.totals.total)}</span></div>
            ${afterTotal(d).replace(/<div class="trow"><span>Paid[\s\S]*?<\/div>/, '')}</div>
        </div>
        ${extras(d)}${d.doc.isEstimate ? signature(d) : ''}
        <div style="margin-top:28px;display:flex;justify-content:space-between;font-size:12px;color:#4B5563;border-top:1px solid #E5E7EB;padding-top:12px"><span>${esc(join([d.shop.footer, d.shop.email]))}</span><span>#${esc(d.doc.number)}</span></div>
      </div>
      <div style="height:10px;background:#D7141D;position:absolute;left:0;right:0;bottom:0"></div>
    </article>`;
  }

  /* ---------- 3. Modern minimal ---------- */
  function minimal(d) {
    return `<style>
      .inv-minimal{font-family:Manrope,Helvetica,Arial,sans-serif;padding:60px 72px 48px;color:#1A1C20}
      .inv-minimal .lbl,.inv-minimal .h{color:#6B7280;font-weight:600;margin-bottom:6px}
      .inv-minimal .items thead tr{border-bottom:1px solid #1A1C20}.inv-minimal .items th{color:#6B7280;padding:0 0 10px;text-align:left}
      .inv-minimal .items th.r{text-align:right}.inv-minimal .items td{padding:14px 0;border-bottom:1px solid #E5E7EB;vertical-align:top}
      .inv-minimal .items .desc,.inv-minimal .amt{font-weight:600}
      .inv-minimal .trow{display:flex;justify-content:space-between;padding:3px 0}.inv-minimal .trow span:first-child{color:#4B5563}
      .inv-minimal .bal{font-weight:700}.inv-minimal .bal span:first-child{color:#1A1C20}
      .inv-minimal .xsec{margin-top:26px}.inv-minimal .insp td{padding:4px 6px;border-bottom:1px solid #F0F0F0}
    </style>
    <article class="inv inv-minimal">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:20px">
        ${logo(d, 180, 60, '', true)}
        <div style="text-align:right;line-height:1.6;color:#4B5563;font-size:12px"><div style="font-weight:700;color:#1A1C20">${esc(d.shop.name)}</div>${lines(shopLines(d))}</div>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:24px;margin-top:34px">
        <div><div style="color:#6B7280;font-weight:600">${d.doc.isEstimate ? 'Estimate' : 'Invoice'}</div><div style="font-size:40px;font-weight:800;letter-spacing:-.02em;line-height:1.05">#${esc(d.doc.number)}</div><div style="margin-top:10px;color:#4B5563">${esc(d.doc.date)}${d.tech ? ` · ${esc(d.tech)}` : ''}</div></div>
        <div style="text-align:right"><div style="color:#6B7280;font-weight:600">${d.doc.paid ? 'Amount' : d.doc.isEstimate ? 'Estimated total' : 'Amount due'}</div><div style="font-size:40px;font-weight:300;letter-spacing:-.02em;line-height:1.05">${money(d.doc.paid || d.doc.isEstimate ? d.totals.total : d.totals.balance)}</div>
          <div style="margin-top:10px;font-weight:700;color:${d.doc.statusColor}"><span class="dot" style="background:${d.doc.statusColor}"></span>${esc(d.doc.statusText)}</div></div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:40px;border-top:1px solid #E5E7EB;padding-top:22px;margin-top:28px;line-height:1.7">
        <div><div class="lbl">Billed to</div><div style="font-weight:700;font-size:14px">${esc(d.customer.name)}</div>${lines(custLines(d))}</div>
        <div><div class="lbl">Vehicle</div>${d.vehicle ? `<div style="font-weight:700;font-size:14px">${esc(d.vehicle.label)}</div>${lines(vehLines(d))}` : '—'}</div>
      </div>
      ${d.concern ? `<div style="margin-top:16px;color:#374151">${esc(d.concern)}</div>` : ''}
      <div style="margin-top:28px">${itemsTable(d)}</div>
      <div class="avoid" style="display:flex;justify-content:space-between;gap:30px;margin-top:18px">
        <div style="flex:1;color:#4B5563;line-height:1.6;font-size:12px">${payments(d)}${d.notes ? `<div style="margin-top:10px">${notesBlock(d)}</div>` : ''}</div>
        <div style="width:260px">${totalRows(d)}<div class="trow" style="font-weight:800;font-size:16px;border-top:1px solid #E5E7EB;margin-top:6px;padding-top:9px"><span style="color:#1A1C20">Total</span><span>${money(d.totals.total)}</span></div>${afterTotal(d)}</div>
      </div>
      ${extras(d)}${d.doc.isEstimate ? signature(d) : ''}
      <div style="margin-top:34px;display:flex;justify-content:space-between;align-items:center;font-size:12px;color:#4B5563"><span style="display:flex;gap:10px;align-items:center"><span style="width:24px;height:3px;background:#D7141D;display:inline-block"></span>${esc(d.shop.footer)}</span><span>#${esc(d.doc.number)}</span></div>
    </article>`;
  }

  /* ---------- 4. Shop work order ---------- */
  function workOrder(d) {
    const v = d.vehicle || {};
    const cell = (k, val, mono) => `<div style="padding:6px 10px;border-right:1px solid #CCC;border-bottom:1px solid #CCC;min-width:0"><div style="font-size:11px;color:#555">${k}</div><div style="font-weight:600;overflow-wrap:anywhere;${mono ? "font-family:'IBM Plex Mono',monospace;font-size:11px;letter-spacing:-.02em" : ''}">${esc(val || '—')}</div></div>`;
    return `<style>
      .inv-work{font-family:'IBM Plex Sans',Helvetica,Arial,sans-serif;padding:42px 50px 40px;color:#111}
      .inv-work .h,.inv-work .bx-h{font-size:11px;font-weight:700;letter-spacing:.08em;color:#D7141D;text-transform:uppercase;margin-bottom:4px}
      .inv-work .items{border:1px solid #111}.inv-work .items thead tr{background:#111;color:#fff}.inv-work .items th{font-size:11px;letter-spacing:.06em;text-transform:uppercase;padding:8px 10px}
      .inv-work .items td{padding:8px 10px;border-bottom:1px solid #CCC;vertical-align:top}.inv-work .ttag{font-size:11px;font-weight:700;border:1px solid #111;padding:0 4px;margin-right:4px}
      .inv-work .trow{display:flex;justify-content:space-between;padding:7px 12px;border-bottom:1px solid #CCC}
      .inv-work .bal{font-weight:700;border-bottom:0}
      .inv-work .xsec{border:1px solid #111;padding:8px 12px;margin-top:12px}.inv-work .insp td{padding:3px 6px;border-bottom:1px solid #EEE}
    </style>
    <article class="inv inv-work">
      <div style="display:grid;grid-template-columns:220px 1fr 200px;border:2px solid #111">
        <div style="padding:8px 10px;border-right:2px solid #111;display:flex;align-items:center;justify-content:center">${logo(d, 196, 62)}</div>
        <div style="padding:10px 14px;line-height:1.5;border-right:2px solid #111;font-size:12px"><div style="font-weight:700;font-size:16px;letter-spacing:.03em">${esc(d.shop.name.toUpperCase())}</div>${lines(shopLines(d))}</div>
        <div><div style="background:#D7141D;color:#fff;font-weight:700;font-size:18px;letter-spacing:.1em;text-align:center;padding:8px">${d.doc.type}</div>
          <div style="padding:8px 12px;display:grid;grid-template-columns:auto 1fr;gap:2px 10px;font-size:12px"><span style="color:#555">No.</span><span style="font-family:'IBM Plex Mono',monospace;text-align:right;font-weight:600">${esc(d.doc.number)}</span><span style="color:#555">Date</span><span class="r">${esc(d.doc.date)}</span><span style="color:#555">Status</span><span class="r" style="font-weight:700;color:${d.doc.statusColor}">${esc(d.doc.statusText)}</span></div></div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));border:1px solid #111;border-top:0">
        <div style="padding:8px 12px;border-right:1px solid #111;line-height:1.5"><div class="bx-h">Customer</div><div style="font-weight:600">${esc(join([d.customer.name, d.customer.company]))}</div><div>${esc(join([d.customer.email, d.customer.phone]))}</div>${d.customer.address ? `<div>${esc(d.customer.address)}</div>` : ''}</div>
        <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));margin:0 -1px -1px 0">
          ${cell('Year', v.year)}${cell('Make', v.make)}${cell('Model', v.model)}${cell('VIN', v.vin, true)}${cell('Plate', v.plate)}${cell(`${d.words.odo} in/out`, [v.mi_in, v.mi_out].filter(Boolean).join(' / ') || '')}
        </div>
      </div>
      ${d.concern ? `<div style="border:1px solid #111;padding:8px 12px;margin-top:12px"><span class="bx-h">Concern / work requested&nbsp;&nbsp;</span>${esc(d.concern)}</div>` : ''}
      <div style="margin-top:12px">${itemsTable({ ...d, items: d.items.map(i => ({ ...i, typeTag: i.typeLabel.toUpperCase() })) })}</div>
      <div class="avoid" style="display:grid;grid-template-columns:1fr 260px;gap:12px;margin-top:12px">
        <div style="display:flex;flex-direction:column;gap:12px">
          ${d.payments.length ? `<div style="border:1px solid #111;padding:8px 12px;font-size:12px;line-height:1.5"><div class="bx-h">Payment</div>${payments(d)}</div>` : ''}
          ${d.notes ? `<div style="border:1px solid #111;padding:8px 12px;font-size:12px"><div class="bx-h">Notes</div>${notesBlock(d)}</div>` : ''}
          ${d.tech ? `<div style="border:1px solid #111;padding:8px 12px;font-size:12px"><span class="bx-h">Technician&nbsp;&nbsp;</span>${esc(d.tech)}</div>` : ''}
        </div>
        <div style="border:2px solid #111;align-self:start">${totalRows({ ...d, showBreakdown: true })}
          <div style="display:flex;justify-content:space-between;padding:10px 12px;background:#111;color:#fff;font-weight:700;font-size:17px"><span>TOTAL</span><span>${money(d.totals.total)}</span></div>${afterTotal(d)}</div>
      </div>
      ${extras(d)}${signature(d)}
      <div style="display:flex;justify-content:space-between;font-size:12px;color:#444;border-top:2px solid #D7141D;padding-top:8px;margin-top:16px"><span>${esc(d.shop.footer)}</span><span>${d.doc.type} ${esc(d.doc.number)}</span></div>
    </article>`;
  }

  /* ---------- 5. Racing stripe ---------- */
  function stripe(d) {
    return `<style>
      .inv-stripe{font-family:Inter,Helvetica,Arial,sans-serif;padding:0 0 0 140px}
      .inv-stripe .band{position:absolute;left:0;top:0;bottom:0;width:140px;background:#D7141D}
      @media print{.inv-stripe .band{position:fixed;top:-1in;bottom:-1in}.inv-stripe .band .an{top:calc(1in + 52px)!important}}
      .inv-stripe .an{font-family:Anton,Impact,sans-serif;font-weight:400}
      .inv-stripe .h{font-family:Anton,Impact,sans-serif;font-size:17px;color:#D7141D;letter-spacing:.03em;text-transform:uppercase;margin-bottom:4px}
      .inv-stripe .items thead tr{border-bottom:3px solid #111}.inv-stripe .items th{font-family:Anton,Impact,sans-serif;font-weight:400;font-size:16px;letter-spacing:.04em;text-transform:uppercase;padding:8px 0}
      .inv-stripe .items td{padding:11px 0;border-bottom:1px solid #DDD;vertical-align:top}.inv-stripe .items .desc,.inv-stripe .amt{font-weight:700}
      .inv-stripe .trow{display:flex;justify-content:space-between;padding:3px 0}.inv-stripe .bal{font-weight:700;padding-top:8px}
      .inv-stripe .xsec{margin-top:22px}.inv-stripe .insp td{padding:4px 6px;border-bottom:1px solid #EEE}
    </style>
    <article class="inv inv-stripe">
      <div class="band">
        <div style="position:absolute;top:0;bottom:0;left:104px;width:13px;background:#111"></div><div style="position:absolute;top:0;bottom:0;left:121px;width:6px;background:#fff"></div>
        <div class="an" style="position:absolute;left:14px;top:52px;font-size:116px;line-height:.8;color:#fff;writing-mode:vertical-rl;transform:rotate(180deg);letter-spacing:.02em">${d.doc.type}</div>
      </div>
      <div style="min-width:0;padding:50px 52px 40px 44px">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:16px">${logo(d, 220, 72)}<div style="text-align:right"><div class="an" style="font-size:44px;line-height:1">#${esc(d.doc.number)}</div><div style="font-weight:600;color:#444;margin-top:4px">${esc(d.doc.date)}</div></div></div>
        <div style="font-size:12px;color:#444;line-height:1.5;border-top:3px solid #111;padding-top:10px;margin-top:18px;display:flex;justify-content:space-between;gap:16px"><span><b style="color:#111">${esc(d.shop.name.toUpperCase())}</b>${d.shop.address ? ` · ${esc(d.shop.address)}` : ''}</span><span>${esc(join([d.shop.phone, d.shop.tax_number ? `${d.shop.tax_number_label || 'Tax #'} ${d.shop.tax_number}` : '']))}</span></div>
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;margin-top:20px">
          <div style="background:#F3F3F3;padding:14px 16px;line-height:1.55"><div class="h">Bill to</div><div style="font-weight:700;font-size:15px">${esc(d.customer.name)}</div>${lines(custLines(d))}</div>
          <div style="background:#111;color:#fff;padding:14px 16px;line-height:1.55"><div class="h" style="color:#FF4B53">Vehicle</div>${d.vehicle ? `<div style="font-weight:700;font-size:15px">${esc(d.vehicle.label)}</div><div style="color:#D1D5DB">${lines(vehLines(d))}</div>` : '—'}</div>
        </div>
        ${d.concern ? `<div style="margin-top:14px"><b>Concern:</b> ${esc(d.concern)}</div>` : ''}
        <div style="margin-top:20px">${itemsTable(d)}</div>
        <div class="avoid" style="display:flex;justify-content:space-between;gap:20px;margin-top:18px">
          <div style="flex:1;font-size:12px;line-height:1.6;color:#333;align-self:flex-end">${d.payments.length ? `<div style="font-weight:700;color:#111">Payments</div>${payments(d)}` : ''}${d.notes ? `<div style="margin-top:8px">${notesBlock(d)}</div>` : ''}</div>
          <div style="width:270px">${totalRows(d)}<div style="background:#D7141D;color:#fff;padding:12px 16px;display:flex;justify-content:space-between;align-items:baseline;margin-top:8px"><span class="an" style="font-size:20px;letter-spacing:.04em">TOTAL</span><span class="an" style="font-size:32px">${money(d.totals.total)}</span></div>${afterTotal(d)}</div>
        </div>
        ${extras(d)}${d.doc.isEstimate ? signature(d) : ''}
        <div style="margin-top:28px;display:flex;justify-content:space-between;font-size:12px;color:#555"><span>${esc(d.shop.footer)}</span><span>${esc(d.doc.status === 'paid' ? 'Paid — thank you' : '')}</span></div>
      </div>
    </article>`;
  }

  /* ---------- 6. Night garage ---------- */
  function night(d) {
    return `<style>
      .inv-night{font-family:Inter,Helvetica,Arial,sans-serif;background:#0E0F12;color:#F2F3F5;padding:46px 54px 40px}
      .inv-night .ru{font-family:'Russo One',sans-serif;font-weight:400}
      .inv-night .h{font-family:'Russo One',sans-serif;font-size:12px;color:#FF4B53;letter-spacing:.08em;text-transform:uppercase;margin-bottom:6px}
      .inv-night .card{background:#17191E;border:1px solid #2A2D35;border-radius:10px;padding:14px 16px;line-height:1.55}
      .inv-night .items{border-collapse:separate;border-spacing:0 6px}.inv-night .items th{font-family:'Russo One',sans-serif;font-weight:400;font-size:12px;color:#A9AEB8;letter-spacing:.06em;text-transform:uppercase;padding:0 16px}
      .inv-night .items td{background:#17191E;padding:13px 16px;vertical-align:top}.inv-night .items td:first-child{border-left:4px solid #D7141D;border-radius:8px 0 0 8px}.inv-night .items td:last-child{border-radius:0 8px 8px 0}
      .inv-night .items .desc,.inv-night .amt{font-weight:700}.inv-night .sub{color:#A9AEB8;opacity:1}
      .inv-night .trow{display:flex;justify-content:space-between;padding:3px 0;color:#C7CBD3}.inv-night .bal{font-weight:700;color:#F2F3F5;padding-top:8px}
      .inv-night .xsec{margin-top:20px}.inv-night .insp td{padding:4px 6px;border-bottom:1px solid #2A2D35}
      .inv-night .sig div>div{opacity:.6}
      .inv-night{page:night}
      @page night{margin:0}
      @media print{html,body{background:#0E0F12!important}}
    </style>
    <article class="inv inv-night">
      <div style="position:absolute;left:-120px;top:120px;width:1100px;height:70px;background:#D7141D;transform:rotate(-8deg);opacity:.16"></div>
      <div style="display:flex;justify-content:space-between;align-items:center;position:relative;gap:20px">
        ${d.shop.logo ? `<div style="background:#fff;border-radius:12px;padding:7px 11px">${logo(d, 178, 56)}</div>` : `<div class="ru" style="font-size:22px">${esc(d.shop.name)}</div>`}
        <div style="text-align:right"><div class="ru" style="font-size:46px;line-height:1;letter-spacing:.02em">${d.doc.type}</div><div class="ru" style="color:#FF4B53;font-size:20px;margin-top:4px">#${esc(d.doc.number)}</div></div>
      </div>
      <div style="display:flex;justify-content:space-between;gap:16px;font-size:12px;color:#A9AEB8;position:relative;border-bottom:1px solid #2A2D35;padding:14px 0;margin-bottom:20px"><span><b style="color:#F2F3F5">${esc(d.shop.name.toUpperCase())}</b>${d.shop.address ? ` · ${esc(d.shop.address)}` : ''}${d.shop.phone ? ` · ${esc(d.shop.phone)}` : ''}</span><span>${d.shop.tax_number ? `${esc(d.shop.tax_number_label || 'Tax #')} ${esc(d.shop.tax_number)}` : ''}</span></div>
      <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;position:relative">
        <div class="card"><div class="h">Customer</div><div style="font-weight:700;font-size:14px">${esc(d.customer.name)}</div><div style="color:#C7CBD3">${lines(custLines(d))}</div></div>
        <div class="card"><div class="h">Vehicle</div>${d.vehicle ? `<div style="font-weight:700;font-size:14px">${esc(d.vehicle.label)}</div><div style="color:#C7CBD3">${lines(vehLines(d))}</div>` : '—'}</div>
        <div class="card"><div class="h">Details</div><div style="display:flex;justify-content:space-between"><span style="color:#A9AEB8">Date</span><span>${esc(d.doc.date)}</span></div>${d.tech ? `<div style="display:flex;justify-content:space-between"><span style="color:#A9AEB8">Tech</span><span>${esc(d.tech)}</span></div>` : ''}<div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px"><span style="color:#A9AEB8">Status</span><span style="background:${d.doc.paid ? '#14532D' : '#3A2A10'};color:${d.doc.paid ? '#86EFAC' : '#FCC67A'};font-weight:700;padding:1px 10px;border-radius:99px;font-size:12px">${esc(d.doc.statusText.toUpperCase())}</span></div></div>
      </div>
      ${d.concern ? `<div style="margin-top:14px;color:#C7CBD3;position:relative"><b style="color:#F2F3F5">Concern:</b> ${esc(d.concern)}</div>` : ''}
      <div style="margin-top:16px;position:relative">${itemsTable(d)}</div>
      <div class="avoid" style="display:flex;justify-content:space-between;align-items:flex-end;gap:24px;margin-top:14px;position:relative">
        <div style="flex:1;font-size:12px;color:#C7CBD3;line-height:1.6">${d.payments.length ? `<div style="color:#F2F3F5;font-weight:700">Payments</div>${payments(d)}` : ''}${d.notes ? `<div style="margin-top:8px">${notesBlock(d)}</div>` : ''}</div>
        <div style="width:280px">${totalRows(d)}<div style="background:#D7141D;border-radius:10px;padding:14px 18px;display:flex;justify-content:space-between;align-items:baseline;margin-top:8px"><span class="ru" style="font-size:15px;letter-spacing:.06em">${d.doc.paid ? 'TOTAL PAID' : 'TOTAL'}</span><span class="ru" style="font-size:28px">${money(d.totals.total)}</span></div>${afterTotal(d).replace(/<div class="trow"><span>Paid[\s\S]*?<\/div>/, '')}</div>
      </div>
      ${extras(d)}${d.doc.isEstimate ? signature(d) : ''}
      <div style="margin-top:28px;display:flex;justify-content:space-between;font-size:12px;color:#8C929E;border-top:1px solid #2A2D35;padding-top:12px;position:relative"><span>${esc(join([d.shop.footer, d.shop.email]))}</span><span>#${esc(d.doc.number)}</span></div>
    </article>`;
  }

  /* ---------- 7. Big total ---------- */
  function poster(d) {
    const big = d.doc.paid || d.doc.isEstimate ? d.totals.total : d.totals.balance;
    return `<style>
      .inv-poster{font-family:Archivo,Helvetica,Arial,sans-serif;padding:0 0 38px}
      .inv-poster .ab{font-family:'Archivo Black',sans-serif;font-weight:400}
      .inv-poster .h{font-family:'Archivo Black',sans-serif;font-size:13px;color:#D7141D;letter-spacing:.06em;text-transform:uppercase;margin-bottom:4px}
      .inv-poster .items thead tr{background:#111;color:#fff}.inv-poster .items th{font-family:'Archivo Black',sans-serif;font-weight:400;font-size:13px;letter-spacing:.05em;text-transform:uppercase;padding:10px 12px}
      .inv-poster .items td{padding:11px 12px;border-bottom:2px solid #111;vertical-align:top}.inv-poster .items .desc,.inv-poster .amt{font-weight:700}
      .inv-poster .trow{display:flex;justify-content:space-between;padding:3px 0;font-size:14px}.inv-poster .bal{font-weight:700}
      .inv-poster .xsec{margin-top:22px}.inv-poster .insp td{padding:4px 6px;border-bottom:1px solid #EEE}
    </style>
    <article class="inv inv-poster">
      <div style="background:#D7141D;color:#fff;padding:38px 56px 70px;clip-path:polygon(0 0,100% 0,100% 84%,0 100%);position:relative">
        <div class="ab" style="position:absolute;right:-30px;bottom:34px;font-size:180px;line-height:1;opacity:.08;letter-spacing:-.04em">${esc((d.shop.name.match(/\b\w/g) || ['']).slice(0, 2).join('').toUpperCase())}</div>
        <div style="display:flex;justify-content:space-between;align-items:center;position:relative;gap:20px">
          ${d.shop.logo ? `<div style="background:#fff;border-radius:10px;padding:6px 10px">${logo(d, 170, 54)}</div>` : `<div class="ab" style="font-size:22px">${esc(d.shop.name)}</div>`}
          <div style="text-align:right;font-size:12px;line-height:1.5;color:#FFE4E5"><div style="font-weight:700;color:#fff">${esc(d.shop.name.toUpperCase())}</div>${lines([d.shop.address, join([d.shop.phone, d.shop.tax_number ? `${d.shop.tax_number_label || 'Tax #'} ${d.shop.tax_number}` : ''])])}</div>
        </div>
        <div style="display:flex;justify-content:space-between;align-items:flex-end;margin-top:30px;position:relative;gap:16px">
          <div><div class="ab" style="font-size:20px;letter-spacing:.04em">${d.doc.type} #${esc(d.doc.number)}</div><div class="ab" style="font-size:96px;line-height:.95;letter-spacing:-.03em;margin-top:6px">${money(big)}</div>
            <div style="font-weight:600;margin-top:8px;color:#FFE4E5">${esc(join([d.doc.date, d.customer.name, d.vehicle && d.vehicle.label]))}</div></div>
          <div class="ab" style="border:5px solid #fff;font-size:${d.doc.statusText.length > 6 ? 26 : 40}px;padding:4px 16px;transform:rotate(-10deg);margin-bottom:24px;letter-spacing:.06em;white-space:nowrap">${esc(d.doc.paid ? 'PAID' : d.doc.isEstimate ? 'ESTIMATE' : 'DUE')}</div>
        </div>
      </div>
      <div style="padding:10px 56px 0">
        <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px;line-height:1.55">
          <div><div class="h">Customer</div><div style="font-weight:700">${esc(d.customer.name)}</div>${lines(custLines(d))}</div>
          <div><div class="h">Vehicle</div>${d.vehicle ? `<div style="font-weight:700">${esc(d.vehicle.label)}</div>${lines(vehLines(d))}` : '—'}</div>
          <div><div class="h">${d.doc.isEstimate ? 'Details' : 'Payment'}</div>${d.payments.length ? payments(d) : `<div>${esc(d.doc.statusText)}</div>`}${!d.doc.isEstimate ? `<div style="font-weight:700">Balance ${money(d.totals.balance)}</div>` : ''}${d.tech ? `<div>Tech: ${esc(d.tech)}</div>` : ''}</div>
        </div>
        ${d.concern ? `<div style="margin-top:14px"><b>Concern:</b> ${esc(d.concern)}</div>` : ''}
        <div style="margin-top:20px">${itemsTable(d)}</div>
        <div class="avoid" style="display:flex;justify-content:space-between;gap:24px;margin-top:16px">
          <div style="flex:1;font-size:12px;color:#444">${notesBlock(d)}</div>
          <div style="width:270px">${totalRows(d)}<div class="ab" style="display:flex;justify-content:space-between;border-top:3px solid #D7141D;padding-top:8px;margin-top:6px;font-size:20px"><span>TOTAL</span><span>${money(d.totals.total)}</span></div></div>
        </div>
        ${extras(d)}${d.doc.isEstimate ? signature(d) : ''}
        <div style="margin-top:28px;display:flex;justify-content:space-between;font-size:12px;color:#555;border-top:1px solid #DDD;padding-top:12px"><span>${esc(d.shop.footer)}</span><span>#${esc(d.doc.number)}</span></div>
      </div>
    </article>`;
  }

  /* ---------- 8. Checkered flag ---------- */
  function checkered(d) {
    return `<style>
      .inv-check{font-family:Saira,Helvetica,Arial,sans-serif;padding:0}
      .inv-check .flag{height:22px;background:repeating-conic-gradient(#111 0 25%,#fff 0 50%) 0 0/22px 22px}
      .inv-check .sc{font-family:'Saira Condensed',sans-serif;font-style:italic}
      .inv-check .h{font-family:'Saira Condensed',sans-serif;font-style:italic;font-weight:800;font-size:19px;letter-spacing:.02em;text-transform:uppercase}
      .inv-check .h::after{content:' //';color:#D7141D}
      .inv-check .items thead tr{background:#111;color:#fff}.inv-check .items th{font-family:'Saira Condensed',sans-serif;font-style:italic;font-weight:800;font-size:16px;letter-spacing:.04em;text-transform:uppercase;padding:9px 14px}
      .inv-check .items td{padding:11px 14px;border-bottom:1px solid #DDD;vertical-align:top}.inv-check .items tbody tr:nth-child(even){background:#F6F6F6}.inv-check .items .desc,.inv-check .amt{font-weight:700}
      .inv-check .trow{display:flex;justify-content:space-between;padding:3px 0}.inv-check .bal{font-weight:700;padding-top:8px}
      .inv-check .xsec{margin-top:22px}.inv-check .insp td{padding:4px 6px;border-bottom:1px solid #EEE}
    </style>
    <article class="inv inv-check">
      <div class="flag"></div>
      <div style="padding:30px 56px 0;display:flex;justify-content:space-between;align-items:center;gap:20px">
        ${logo(d, 220, 72)}
        <div style="background:#D7141D;color:#fff;transform:skewX(-14deg);padding:10px 30px 12px;margin-right:8px"><div style="transform:skewX(14deg);text-align:right"><div class="sc" style="font-weight:900;font-size:44px;line-height:1">${d.doc.type}</div><div class="sc" style="font-weight:700;font-size:17px">#${esc(d.doc.number)} · ${esc(d.doc.date.toUpperCase())}</div></div></div>
      </div>
      <div style="padding:20px 56px 36px">
        <div style="font-size:12px;color:#444;display:flex;justify-content:space-between;gap:16px;border-bottom:2px solid #111;padding-bottom:10px"><span><b style="color:#111">${esc(d.shop.name.toUpperCase())}</b>${d.shop.address ? ` · ${esc(d.shop.address)}` : ''}${d.shop.phone ? ` · ${esc(d.shop.phone)}` : ''}</span><span>${d.shop.tax_number ? `${esc(d.shop.tax_number_label || 'Tax #')} ${esc(d.shop.tax_number)}` : ''}</span></div>
        <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;margin-top:20px;line-height:1.55">
          <div><div class="h">Customer</div><div style="font-weight:700;font-size:14px">${esc(d.customer.name)}</div>${lines(custLines(d))}</div>
          <div><div class="h">Vehicle</div>${d.vehicle ? `<div style="font-weight:700;font-size:14px">${esc(d.vehicle.label)}</div>${lines(vehLines(d))}` : '—'}</div>
        </div>
        ${d.concern ? `<div style="margin-top:14px"><b>Concern:</b> ${esc(d.concern)}</div>` : ''}
        <div style="margin-top:20px">${itemsTable(d)}</div>
        <div class="avoid" style="display:flex;justify-content:space-between;align-items:flex-end;gap:24px;margin-top:18px">
          <div style="flex:1;font-size:12px;line-height:1.6;color:#333">${d.doc.paid ? `<div class="sc" style="font-weight:800;font-size:18px;color:#111">PAID IN FULL <span style="color:#D7141D">✓</span></div>` : ''}${payments(d)}${d.notes ? `<div style="margin-top:8px">${notesBlock(d)}</div>` : ''}</div>
          <div style="width:280px">${totalRows(d)}<div style="background:#111;color:#fff;transform:skewX(-14deg);padding:10px 20px;margin-top:8px"><div style="transform:skewX(14deg);display:flex;justify-content:space-between;align-items:baseline"><span class="sc" style="font-weight:800;font-size:20px">TOTAL</span><span class="sc" style="font-weight:900;font-size:32px;color:#FF4B53">${money(d.totals.total)}</span></div></div>${afterTotal(d)}</div>
        </div>
        ${extras(d)}${d.doc.isEstimate ? signature(d) : ''}
        <div style="margin-top:28px;display:flex;justify-content:space-between;align-items:center;font-size:12px;color:#555"><span>${esc(join([d.shop.footer, d.shop.email]))}</span>
          <span style="display:flex;gap:5px" aria-hidden="true">${[1, .65, .35].map(o => `<span style="width:18px;height:14px;background:#D7141D;transform:skewX(-20deg);opacity:${o}"></span>`).join('')}</span></div>
      </div>
      <div class="flag"></div>
    </article>`;
  }

  const STYLES = [
    { id: 'classic', name: 'Classic', desc: 'Clean and familiar, dark table header, red accent', fn: classic },
    { id: 'bold', name: 'Bold header', desc: 'Black header band with a red slash', fn: boldHeader },
    { id: 'minimal', name: 'Modern minimal', desc: 'Lots of white space, big light total', fn: minimal },
    { id: 'workorder', name: 'Shop work order', desc: 'Boxed form with vehicle grid and signature', fn: workOrder },
    { id: 'stripe', name: 'Racing stripe', desc: 'Red side band with vertical title', fn: stripe },
    { id: 'night', name: 'Night garage', desc: 'Dark page, best for email (uses ink if printed)', fn: night },
    { id: 'poster', name: 'Big total', desc: 'Red banner with a huge amount and stamp', fn: poster },
    { id: 'checkered', name: 'Checkered flag', desc: 'Racing flag strips and italic headings', fn: checkered }
  ];

  window.InvoiceStyles = {
    list: STYLES.map(({ id, name, desc }) => ({ id, name, desc })),
    render(id, data) {
      const s = STYLES.find(x => x.id === id) || STYLES[0];
      return `<style>${BASE}</style>` + s.fn(data);
    }
  };
})();
