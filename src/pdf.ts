// Client-side invoice PDF. The invoice is laid out as an off-screen node with
// inline styles, captured to a canvas (so Arabic text is shaped by the browser),
// then placed on an A4 page with jsPDF.
import { jsPDF } from "jspdf";
import html2canvas from "html2canvas";

type Payload = { invoice: any; items: any[]; totals: any; settings: Record<string, string> };

const money = (n: number, currency: string) =>
  `${currency} ${Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const dateLabel = (value: string | null | undefined) => {
  if (!value) return "—";
  const d = new Date(value);
  if (isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};

function buildNode(data: Payload): HTMLDivElement {
  const { invoice, items, totals, settings } = data;
  const currency = invoice.currency || "EGP";
  const root = document.createElement("div");
  root.style.cssText = [
    "position:fixed", "left:-10000px", "top:0", "width:794px", "background:#ffffff",
    "padding:56px 56px 48px", "box-sizing:border-box",
    "font-family:'Instrument Sans','IBM Plex Sans Arabic',system-ui,sans-serif", "color:#17141f",
  ].join(";");

  const rows = items
    .map((it) => {
      const qty = Number(it.qty || 0);
      const price = Number(it.unit_price || 0);
      return `<tr>
        <td style="padding:11px 0;border-bottom:1px solid #ece9f3;font-size:12.5px">${escapeHtml(it.description || "")}</td>
        <td style="padding:11px 0;border-bottom:1px solid #ece9f3;font-size:12.5px;text-align:right;width:60px">${qty}</td>
        <td style="padding:11px 0;border-bottom:1px solid #ece9f3;font-size:12.5px;text-align:right;width:120px">${money(price, currency)}</td>
        <td style="padding:11px 0;border-bottom:1px solid #ece9f3;font-size:12.5px;text-align:right;width:130px;font-weight:600">${money(qty * price, currency)}</td>
      </tr>`;
    })
    .join("");

  root.innerHTML = `
    <div style="display:flex;align-items:flex-start;justify-content:space-between">
      <div style="display:flex;align-items:center;gap:12px">
        <div style="width:40px;height:40px;border-radius:12px;background:#6d3bf5;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:18px">N</div>
        <div>
          <div style="font-size:16px;font-weight:700;letter-spacing:-0.01em">${escapeHtml(settings.workspace_name || "NEXORA CRM")}</div>
          <div style="font-size:11px;color:#7c7790">Customer workspace</div>
        </div>
      </div>
      <div style="text-align:right">
        <div style="font-size:10.5px;letter-spacing:0.14em;text-transform:uppercase;color:#8b8798">Invoice</div>
        <div style="font-size:20px;font-weight:700;letter-spacing:-0.02em">${escapeHtml(invoice.number)}</div>
        <div style="font-size:11.5px;color:#7c7790;margin-top:4px">${escapeHtml(String(invoice.status || "").toUpperCase())}</div>
      </div>
    </div>

    <div style="height:1px;background:#ece9f3;margin:26px 0 22px"></div>

    <div style="display:flex;gap:40px">
      <div style="flex:1">
        <div style="font-size:10.5px;letter-spacing:0.12em;text-transform:uppercase;color:#8b8798;margin-bottom:6px">Billed to</div>
        <div style="font-size:13.5px;font-weight:600">${escapeHtml(invoice.contact_name || invoice.company_name || "—")}</div>
        ${invoice.contact_email ? `<div style="font-size:11.5px;color:#6f6a80">${escapeHtml(invoice.contact_email)}</div>` : ""}
        ${invoice.contact_phone ? `<div style="font-size:11.5px;color:#6f6a80">${escapeHtml(invoice.contact_phone)}</div>` : ""}
        ${invoice.company_name && invoice.contact_name ? `<div style="font-size:11.5px;color:#6f6a80">${escapeHtml(invoice.company_name)}</div>` : ""}
      </div>
      <div style="width:220px">
        <div style="display:flex;justify-content:space-between;font-size:11.5px;color:#6f6a80;margin-bottom:6px"><span>Issued</span><span style="color:#17141f">${dateLabel(invoice.issue_date)}</span></div>
        <div style="display:flex;justify-content:space-between;font-size:11.5px;color:#6f6a80;margin-bottom:6px"><span>Due</span><span style="color:#17141f">${dateLabel(invoice.due_date)}</span></div>
        <div style="display:flex;justify-content:space-between;font-size:11.5px;color:#6f6a80"><span>Currency</span><span style="color:#17141f">${escapeHtml(currency)}</span></div>
      </div>
    </div>

    <table style="width:100%;border-collapse:collapse;margin-top:28px">
      <thead>
        <tr>
          <th style="text-align:left;font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:#8b8798;padding-bottom:8px;border-bottom:1px solid #dcd7ea">Description</th>
          <th style="text-align:right;font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:#8b8798;padding-bottom:8px;border-bottom:1px solid #dcd7ea">Qty</th>
          <th style="text-align:right;font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:#8b8798;padding-bottom:8px;border-bottom:1px solid #dcd7ea">Unit</th>
          <th style="text-align:right;font-size:10px;letter-spacing:0.12em;text-transform:uppercase;color:#8b8798;padding-bottom:8px;border-bottom:1px solid #dcd7ea">Amount</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>

    <div style="display:flex;justify-content:flex-end;margin-top:18px">
      <div style="width:290px">
        <div style="display:flex;justify-content:space-between;font-size:12px;padding:5px 0;color:#5d5870"><span>Subtotal</span><span>${money(totals.subtotal, currency)}</span></div>
        ${Number(invoice.discount || 0) ? `<div style="display:flex;justify-content:space-between;font-size:12px;padding:5px 0;color:#5d5870"><span>Discount</span><span>-${money(invoice.discount, currency)}</span></div>` : ""}
        <div style="display:flex;justify-content:space-between;font-size:12px;padding:5px 0;color:#5d5870"><span>Tax (${Number(invoice.tax_rate || 0)}%)</span><span>${money(totals.tax, currency)}</span></div>
        <div style="display:flex;justify-content:space-between;font-size:14.5px;font-weight:700;padding:10px 0 0;margin-top:6px;border-top:1px solid #dcd7ea"><span>Total</span><span>${money(totals.total, currency)}</span></div>
      </div>
    </div>

    ${invoice.notes ? `<div style="margin-top:26px"><div style="font-size:10.5px;letter-spacing:0.12em;text-transform:uppercase;color:#8b8798;margin-bottom:6px">Notes</div><div style="font-size:11.5px;color:#5d5870;line-height:1.55">${escapeHtml(invoice.notes)}</div></div>` : ""}

    <div style="margin-top:40px;padding-top:14px;border-top:1px solid #ece9f3;display:flex;justify-content:space-between;font-size:10.5px;color:#8b8798">
      <span>${escapeHtml(settings.workspace_name || "NEXORA CRM")} · generated ${dateLabel(new Date().toISOString())}</span>
      <span>${escapeHtml(invoice.number)}</span>
    </div>
  `;
  return root;
}

function escapeHtml(value: string) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export async function downloadInvoicePdf(data: Payload, filename?: string) {
  const node = buildNode(data);
  document.body.appendChild(node);
  try {
    const canvas = await html2canvas(node, { scale: 2, backgroundColor: "#ffffff", logging: false, useCORS: true });
    const pdf = new jsPDF({ unit: "pt", format: "a4", orientation: "portrait" });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 24;
    const imgWidth = pageWidth - margin * 2;
    const imgHeight = (canvas.height * imgWidth) / canvas.width;
    const image = canvas.toDataURL("image/jpeg", 0.94);
    const usable = pageHeight - margin * 2;
    const pages = Math.max(1, Math.ceil(imgHeight / usable));
    for (let page = 0; page < pages; page++) {
      if (page > 0) pdf.addPage();
      pdf.addImage(image, "JPEG", margin, margin - page * usable, imgWidth, imgHeight);
    }
    pdf.save(filename || `${data.invoice.number}.pdf`);
  } finally {
    node.remove();
  }
}
