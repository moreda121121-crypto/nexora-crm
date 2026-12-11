import React, { useEffect, useState } from "react";
import { api, fmtDate, isoDay, money } from "../api";
import { useApp } from "../App";
import { Button, ConfirmButton, EmptyState, Field, Icon, Input, Logo, Modal, Pill, Select, Spinner, Textarea, useToast } from "../ui";
import Attachments from "../Attachments";
import { useBarcodeScan } from "../scan";
import { discountFor } from "../posTotals";
import { downloadInvoicePdf } from "../pdf";
import { describePrintFailure, openDrawer } from "../escpos";
import { directPrintSupported, printReceipt } from "../receipt";

const STATUS_TONE: Record<string, string> = { draft: "soft", sent: "warn", partial: "warn", paid: "ok", void: "danger" };

export default function Invoices({ id, till = false }: { id?: string; till?: boolean }) {
  const { t, locale, currency, boot, can, navigate } = useApp();
  const toast = useToast();
  const [data, setData] = useState<any>(null);
  const [detail, setDetail] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [sendBusy, setSendBusy] = useState(false);
  const [directBusy, setDirectBusy] = useState(false);
  const [drawerBusy, setDrawerBusy] = useState(false);
  const [contacts, setContacts] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  // Every payment the shop takes is its own dated row. The form starts on today
  // with the balance as the placeholder, because that is the usual case: the
  // customer pays what is left.
  const [pay, setPay] = useState<any>({ amount: "", paid_at: isoDay(new Date()), method: "cash", note: "" });
  // The person at the counter is also the person whose drawer this is, so the
  // till shows the day's three balances and opens the drawer if it is not there
  // yet. It never writes to it: only a saved sale or purchase does that.
  const [shift, setShift] = useState<any>(null);
  const [newCust, setNewCust] = useState<any>({ name: "", phone: "" });
  const [custBusy, setCustBusy] = useState(false);
  const [payBusy, setPayBusy] = useState(false);
  // The archive search a shop uses every day: a customer's name, their phone, or
  // an invoice number. It reads the rows already loaded, so it answers as he
  // types and works on a phone with no signal to spare.
  const [q, setQ] = useState("");
  // The till is this page now. It sends its own tax rate, and it is zero: the
  // shop is not charging tax and the receipt prints no tax line. The field stays
  // on the form so a taxed invoice is still possible, but it starts at zero
  // instead of inheriting a settings default nobody at the counter chose.
  const [form, setForm] = useState<any>({
    currency: currency,
    tax_rate: 0,
    discount: 0,
    discount_type: "amount",
    discount_value: 0,
    issue_date: isoDay(new Date()),
    due_date: isoDay(new Date(Date.now() + 14 * 864e5)),
    status: "draft",
    // How the customer is paying, and how much of it right now. Empty means the
    // whole sale: a walk-in pays at the counter unless somebody types otherwise.
    payment_method: "cash",
    paid_amount: "",
    items: [{ description: "", qty: 1, unit_price: 0 }],
  });

  const load = async () => {
    setLoading(true);
    try {
      setData(await api.get<any>("/api/invoices"));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (!till) return;
    api.get<any>("/api/drawer").then(setShift).catch(() => setShift(null));
  }, [till]);

  // A customer who is not in the book yet is two fields and one tap, right where
  // the cashier already is, instead of a trip to جهات الاتصال and back.
  const addCustomer = async () => {
    const name = String(newCust.name || "").trim();
    if (!name) {
      toast.push(t("invoices.customerNameRequired"), "error");
      return;
    }
    setCustBusy(true);
    try {
      const res = await api.post<any>("/api/contacts", {
        name,
        phone: String(newCust.phone || "").trim(),
        relationship: "customer",
        source: "الكاشير",
      });
      const list = await api.get<any>("/api/contacts");
      setContacts(list.rows || []);
      if (res?.contact?.id) setForm((prev: any) => ({ ...prev, contact_id: res.contact.id }));
      setContactQuery(name);
      setNewCust({ name: "", phone: "" });
      toast.push(t("invoices.customerAdded"), "ok");
    } catch {
      toast.push(t("error.generic"), "error");
    } finally {
      setCustBusy(false);
    }
  };

  const methodLabel = (m: string) => t(`invoices.payMethod${m.charAt(0).toUpperCase()}${m.slice(1)}`);

  useEffect(() => {
    if (id) api.get<any>(`/api/invoices/${id}`).then(setDetail).catch(() => setDetail(null));
    else setDetail(null);
  }, [id]);

  useEffect(() => {
    api.get<any>("/api/contacts?pageSize=50").then((r) => setContacts(r.rows)).catch(() => {});
    api.get<any>("/api/products?view=slim").then((r) => setProducts(r.rows || [])).catch(() => {});
  }, []);

  // A barcode gun in keyboard mode is a keyboard: it types the code wherever the
  // cursor happens to be. The page listens on the document, so a scan lands on the
  // invoice without anyone clicking a box first, and every scan answers out loud -
  // the item that went in, or the exact code that matched nothing.
  const [scanNote, setScanNote] = useState<{ code: string; ok: boolean; text: string } | null>(null);

  const addScannedCode = (raw: string) => {
    const code = String(raw || "").trim();
    if (!code) return;
    const wanted = code.toUpperCase();
    const product = products.find(
      (p: any) => String(p.code || "").toUpperCase() === wanted || String(p.barcode || "") === code
    );
    if (!product) {
      setScanNote({ code, ok: false, text: "" });
      return;
    }
    const name = locale === "ar" && product.name_ar ? product.name_ar : product.name;
    const price = Number(product.price || 0);
    const line = {
      product_id: product.id,
      variant: "",
      description: name,
      description_ar: product.name_ar || "",
      qty: 1,
      unit_price: price,
      catalogue_price: price,
    };
    // The line goes into whatever the form holds at the moment the gun fires,
    // never into a copy captured when the handler was created: a scan that
    // arrives while a keystroke is still settling must not be overwritten by it.
    setForm((prev: any) => {
      const items = [...(prev.items || [])];
      const blank = items.findIndex((i: any) => !String(i.description || "").trim() && !i.product_id);
      if (blank >= 0) items[blank] = line;
      else items.push(line);
      return { ...prev, items };
    });
    setScanNote({ code, ok: true, text: `${name} · ${money(price, form.currency, locale)}` });
  };

  useBarcodeScan(addScannedCode);

  // A walk-in sale must not be slowed down by the customer field, so the search
  // is optional: type a name or a phone, pick from what is left, or leave it
  // empty and the invoice saves with no customer at all.
  const [contactQuery, setContactQuery] = useState("");
  const filteredContacts = (() => {
    const q = contactQuery.trim().toLowerCase();
    if (!q) return contacts;
    return contacts.filter((c: any) => {
      const name = String(c.name || "").toLowerCase();
      const nameAr = String(c.name_ar || "").toLowerCase();
      const phone = String(c.phone || "").replace(/\s+/g, "");
      return name.indexOf(q) >= 0 || nameAr.indexOf(q) >= 0 || phone.indexOf(q.replace(/\s+/g, "")) >= 0;
    });
  })();
  useEffect(() => {
    if (!contactQuery.trim()) return;
    if (filteredContacts.length !== 1) return;
    const only = filteredContacts[0];
    if (form.contact_id !== only.id) setForm((prev: any) => ({ ...prev, contact_id: only.id }));
  }, [contactQuery, filteredContacts.length]);

  const create = async () => {
    const items = (form.items as any[]).filter((i) => String(i.description || "").trim());
    if (!items.length) return toast.push(t("invoices.lineItems"), "error");
    // The server takes a discount as an amount, so the percentage on screen is
    // turned into piastres here, by the same function the screen totals use.
    const subtotalNow = items.reduce((sum: number, i: any) => sum + Number(i.qty || 0) * Number(i.unit_price || 0), 0);
    const { amount } = discountFor(subtotalNow, form.discount_type, Number(form.discount_value || 0));
    try {
      const res = await api.post<{ id: string; number: string }>("/api/invoices", {
        ...form,
        items,
        discount: amount,
        tax_rate: Number(form.tax_rate) || 0,
      });
      // The money and the paper happen together: the invoice is saved, then the
      // payment is recorded in the method he picked, which is what puts the cash
      // in the drawer. A part payment leaves the invoice مسدد جزئي.
      const dueTotal = Math.round((subtotalNow - amount + ((subtotalNow - amount) * (Number(form.tax_rate) || 0)) / 100) * 100) / 100;
      const paidNow = String(form.paid_amount).trim() === "" ? dueTotal : Math.round(Number(form.paid_amount) * 100) / 100;
      if (Number.isFinite(paidNow) && paidNow > 0) {
        await api.post(`/api/invoices/${res.id}/payments`, {
          amount: paidNow,
          paid_at: isoDay(new Date()),
          method: form.payment_method || "cash",
          note: "",
        });
      }
      setForm({
        ...form,
        discount: 0,
        discount_value: 0,
        paid_amount: "",
        items: [{ description: "", qty: 1, unit_price: 0 }],
      });
      await load();
      // The sale is recorded before any paper exists: طبع saves it and then opens
      // its receipt, so a slip can never be handed over for an invoice that was
      // never written down.
      navigate(`/print/invoice/${res.id}?format=thermal&auto=1`);
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    }
  };

  // الكاشير is a page now, not a sheet: after a sale it empties itself and stays
  // where it is, ready for the next customer.
  const resetForm = () => {
    setForm({
      currency,
      tax_rate: 0,
      discount: 0,
      discount_type: "amount",
      discount_value: 0,
      issue_date: isoDay(new Date()),
      due_date: isoDay(new Date(Date.now() + 14 * 864e5)),
      status: "draft",
      payment_method: "cash",
      paid_amount: "",
      items: [{ description: "", qty: 1, unit_price: 0 }],
    });
    setContactQuery("");
  };

  const setStatus = async (invoiceId: string, status: string) => {
    try {
      await api.patch(`/api/invoices/${invoiceId}`, { status });
      await load();
      if (id) setDetail(await api.get<any>(`/api/invoices/${id}`));
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    }
  };

  const exportPdf = async (payload: any) => {
    if (!payload?.invoice) return;
    setPdfBusy(true);
    try {
      await downloadInvoicePdf(payload);
      toast.push(t("invoices.pdfReady"));
    } catch {
      toast.push(t("error.generic"), "error");
    } finally {
      setPdfBusy(false);
    }
  };

  const shareLink = async (invoiceId: string) => {
    setShareBusy(true);
    try {
      const res = await api.post<any>(`/api/invoices/${invoiceId}/share`);
      const url = `${window.location.origin}${res.path}`;
      try {
        await navigator.clipboard.writeText(url);
        toast.push(t("invoices.linkCopied"));
      } catch {
        window.prompt(t("invoices.shareLink"), url);
      }
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setShareBusy(false);
    }
  };

  const revokeLink = async (invoiceId: string) => {
    try {
      await api.post(`/api/invoices/${invoiceId}/revoke`, {});
      toast.push(t("invoices.revoked"));
      await load();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    }
  };

  const sendInvoice = async (invoiceId: string) => {
    setSendBusy(true);
    try {
      const res = await api.post<any>(`/api/invoices/${invoiceId}/send`, { origin: window.location.origin });
      if (res.sent) {
        toast.push(t("invoices.emailSent"));
        await load();
        api.get<any>(`/api/invoices/${invoiceId}`).then(setDetail).catch(() => {});
      } else {
        toast.push(res.reason === "email_not_configured" ? t("invoices.emailOff") : `${t("error.generic")} (${res.reason})`, "error");
      }
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setSendBusy(false);
    }
  };

  // The receipt goes to the printer as pixels, with the drawer kick in front of
  // it, so a cash sale opens the drawer in the same action as the print.
  const receiptLines = (data: any) => {
    const { invoice, items, totals, settings } = data;
    const cur = invoice.currency;
    const lines: any[] = [];
    lines.push({ text: settings.receipt_title_ar || settings.workspace_name || "NEXORA", size: 34, bold: true, align: "center" });
    lines.push({ rule: true });
    if (settings.storefront_whatsapp) lines.push({ text: String(settings.storefront_whatsapp), size: 20, align: "center" });
    lines.push({ text: invoice.number, size: 26, bold: true, align: "center", gap: 6 });
    lines.push({ text: fmtDate(invoice.issue_date), size: 20, align: "center", gap: 10 });
    for (const it of items || []) {
      const variant = it.variant ? ` (${it.variant})` : "";
      lines.push({ text: `${it.qty} x ${it.description}${variant}`, size: 21 });
      lines.push({ text: money(Number(it.qty) * Number(it.unit_price), cur, locale), size: 19, align: "right" });
    }
    lines.push({ text: `${t("receipt.gross")}: ${money(totals.subtotal, cur, locale)}`, size: 20, align: "right", gap: 8 });
    if (Number(invoice.discount) > 0) {
      lines.push({ text: `${t("receipt.discount")}: ${money(Number(invoice.discount), cur, locale)}`, size: 20, align: "right" });
    }
    if (Number(totals.tax) > 0) {
      lines.push({ text: `${t("common.tax")} ${invoice.tax_rate}%: ${money(totals.tax, cur, locale)}`, size: 20, align: "right" });
    }
    lines.push({ text: `${t("receipt.net")}: ${money(totals.total, cur, locale)}`, size: 26, bold: true, align: "right", gap: 8 });
    return lines;
  };

  const printDirect = async (invoiceId: string) => {
    setDirectBusy(true);
    try {
      const data = detail?.invoice?.id === invoiceId ? detail : await api.get<any>(`/api/invoices/${invoiceId}`);
      await printReceipt(receiptLines(data));
      toast.push(t("invoices.receiptSent"));
    } catch (e: any) {
      const failure = describePrintFailure(e);
      toast.push(failure === "unsupported" ? t("print.unsupported") : failure === "busy" ? t("print.busy") : t("print.maybe"), "error");
    } finally {
      setDirectBusy(false);
    }
  };

  const kickDrawer = async () => {
    setDrawerBusy(true);
    try {
      await openDrawer();
      toast.push(t("invoices.drawerSent"));
    } catch (e: any) {
      const failure = describePrintFailure(e);
      toast.push(failure === "unsupported" ? t("print.unsupported") : failure === "busy" ? t("print.busy") : t("print.maybe"), "error");
    } finally {
      setDrawerBusy(false);
    }
  };

  const zeroTax = async (invoiceId: string) => {
    try {
      await api.patch(`/api/invoices/${invoiceId}`, { tax_rate: 0 });
      toast.push(t("invoices.zeroTaxDone"));
      await load();
      setDetail(await api.get<any>(`/api/invoices/${invoiceId}`));
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    }
  };

  const voidInvoice = async (invoiceId: string) => {
    try {
      await api.patch(`/api/invoices/${invoiceId}`, { status: "void" });
      toast.push(t("invoices.voided"));
      await load();
      setDetail(await api.get<any>(`/api/invoices/${invoiceId}`));
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    }
  };

  const removeInvoice = async (invoiceId: string) => {
    try {
      await api.del(`/api/invoices/${invoiceId}`);
      toast.push(t("invoices.deleted"));
      navigate("/invoices");
      await load();
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    }
  };

  const print = (invoiceId: string, format: "a4" | "thermal") => {
    window.open(`/print/invoice/${invoiceId}?format=${format}&auto=1`, "_blank", "width=900,height=1000");
  };

  const reloadDetail = async (invoiceId: string) => {
    const fresh = await api.get<any>(`/api/invoices/${invoiceId}`);
    setDetail(fresh);
    setData(await api.get<any>("/api/invoices"));
    return fresh;
  };

  const addPayment = async () => {
    if (!detail) return;
    const amount = Number(pay.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.push(t("invoices.amountRequired"), "error");
      return;
    }
    setPayBusy(true);
    try {
      await api.post(`/api/invoices/${detail.invoice.id}/payments`, {
        amount,
        paid_at: pay.paid_at,
        method: pay.method,
        note: pay.note,
      });
      const fresh = await reloadDetail(detail.invoice.id);
      setPay({ amount: "", paid_at: isoDay(new Date()), method: pay.method, note: "" });
      toast.push(`${t("invoices.paymentSaved")} · ${t("invoices.remaining")}: ${money(fresh.due ?? 0, fresh.invoice.currency, locale)}`, "ok");
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    } finally {
      setPayBusy(false);
    }
  };

  const removePayment = async (paymentId: string) => {
    if (!detail) return;
    try {
      await api.del(`/api/invoices/${detail.invoice.id}/payments/${paymentId}`);
      await reloadDetail(detail.invoice.id);
      toast.push(t("invoices.paymentRemoved"), "ok");
    } catch (e: any) {
      toast.push(e.status === 403 ? t("error.forbidden") : t("error.generic"), "error");
    }
  };

  const subtotal = (form.items as any[]).reduce((s, i) => s + Number(i.qty || 0) * Number(i.unit_price || 0), 0);
  const disc = discountFor(subtotal, form.discount_type, Number(form.discount_value || 0));
  // The discount is exactly what posTotals says it is, piastres included, and
  // the total is the subtotal minus that same number, so the three figures on
  // screen add up and the paper prints the identical three.
  const discountAmount = disc.amount;
  const tax = ((subtotal - discountAmount) * Number(form.tax_rate || 0)) / 100;
  const total = subtotal - discountAmount + tax;
  // What the cashier hands back when the customer pays with a note.
  const change = Math.max(0, Math.round((Number(form.paid_amount || 0) - total) * 100) / 100);

  // The same fields are the till page and, for anything that still opens in a
  // sheet, the sheet's body. One definition, so they can never drift apart.
  const formFields = (
    <>
        <div className="form-grid">
          <Field label={locale === "ar" ? "ابحث عن العميل بالاسم أو التليفون" : "Find the customer by name or phone"}>
            <Input
              value={contactQuery}
              placeholder={locale === "ar" ? "اكتب حرفين من الاسم أو رقم التليفون" : "Type a few letters of the name or a phone number"}
              onChange={(e) => setContactQuery(e.target.value)}
            />
          </Field>
          {contactQuery.trim() && filteredContacts.length === 0 ? (
            <Field label={t("invoices.newCustomer")} className="span-2">
              <div className="till-newcust">
                <Input
                  value={newCust.name}
                  placeholder={t("common.name")}
                  onChange={(e) => setNewCust({ ...newCust, name: e.target.value })}
                />
                <Input
                  dir="ltr"
                  value={newCust.phone}
                  placeholder={t("drawer.phone")}
                  onChange={(e) => setNewCust({ ...newCust, phone: e.target.value })}
                />
                <Button icon="plus" loading={custBusy} onClick={addCustomer}>
                  {t("common.add")}
                </Button>
              </div>
            </Field>
          ) : null}
          <Field label={t("invoices.customer")}>
            <Select
              value={form.contact_id || ""}
              onChange={(e) => setForm({ ...form, contact_id: e.target.value })}
              options={[{ value: "", label: t("invoices.noCustomer") }, ...filteredContacts.map((c: any) => ({ value: c.id, label: `${c.name}${c.phone ? ` · ${c.phone}` : ""}` }))]}
            />
          </Field>
          <Field label={t("invoices.status")}>
            <Select
              value={form.status}
              onChange={(e) => setForm({ ...form, status: e.target.value })}
              options={["draft", "sent", "paid"].map((s) => ({ value: s, label: t(`invoices.${s}`) }))}
            />
          </Field>
          <Field label={t("drawer.method")}>
            <Select
              value={form.payment_method || "cash"}
              onChange={(e) => setForm({ ...form, payment_method: e.target.value })}
              options={[
                { value: "cash", label: t("invoices.payMethodCash") },
                { value: "vodafone", label: t("invoices.payMethodVodafone") },
                { value: "instapay", label: t("invoices.payMethodInstapay") },
              ]}
            />
          </Field>
          <Field label={t("invoices.paymentAmount")} hint={t("invoices.paidHint")}>
            <Input
              type="number"
              step="0.01"
              min="0"
              value={form.paid_amount}
              placeholder={String(total)}
              onChange={(e) => setForm({ ...form, paid_amount: e.target.value })}
            />
          </Field>
          <Field label={t("invoices.issueDate")}>
            <Input type="date" dir="ltr" value={form.issue_date} onChange={(e) => setForm({ ...form, issue_date: e.target.value })} />
          </Field>
          <Field label={t("invoices.dueDate")}>
            <Input type="date" dir="ltr" value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} />
          </Field>
        </div>

        <div>
          <div className="inv-label">{t("invoices.lineItems")}</div>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, marginBottom: 10 }}>
            <input
              data-scan-box="1"
              aria-label={locale === "ar" ? "امسح الباركود أو اكتب الكود" : "Scan or type a code"}
              placeholder={locale === "ar" ? "امسح الباركود أو اكتب الكود" : "Scan the barcode or type the item code"}
              style={{
                flex: "1 1 260px",
                height: 38,
                borderRadius: 10,
                border: "1px solid var(--line, #e6e3ee)",
                padding: "0 12px",
                font: "inherit",
              }}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                const input = e.currentTarget as HTMLInputElement;
                const value = input.value;
                input.value = "";
                addScannedCode(value);
              }}
            />
            {scanNote ? (
              <span
                role="status"
                style={{ fontSize: 13, fontWeight: 600, color: scanNote.ok ? "#1a7f4b" : "#b3261e" }}
              >
                {scanNote.ok
                  ? locale === "ar"
                    ? `اتضاف: ${scanNote.text}`
                    : `Added: ${scanNote.text}`
                  : locale === "ar"
                    ? `الكود اللي وصل: ${scanNote.code} — مفيش صنف بالكود ده`
                    : `Scanned ${scanNote.code} — no item carries this code`}
              </span>
            ) : null}
          </div>
          <div className="items-editor">
            {(form.items as any[]).map((item, idx) => (
              <div className="item-row inv-item" key={idx}>
                <div className="inv-product">
                  <Select
                    value={item.product_id || ""}
                    onChange={(e) => {
                      const productId = e.target.value;
                      const product = products.find((p: any) => p.id === productId);
                      const items = [...form.items];
                      items[idx] = product
                        ? {
                            ...item,
                            product_id: product.id,
                            variant: "",
                            description: locale === "ar" && product.name_ar ? product.name_ar : product.name,
                            description_ar: product.name_ar || "",
                            unit_price: Number(product.price || 0),
                            catalogue_price: Number(product.price || 0),
                          }
                        : { ...item, product_id: "", variant: "", description_ar: "" };
                      setForm({ ...form, items });
                    }}
                    options={[
                      { value: "", label: t("invoices.typedLine") },
                      ...products.map((p: any) => ({
                        value: p.id,
                        label: `${p.code} · ${locale === "ar" && p.name_ar ? p.name_ar : p.name}${Number(p.stock) > 0 ? ` (${p.stock})` : ""}`,
                      })),
                    ]}
                  />
                  {(() => {
                    // A clothing item is sold in a size, and the size is what leaves
                    // the shelf, so a picked stock line asks for it.
                    const picked = products.find((p: any) => p.id === item.product_id);
                    const sizes: string[] = picked?.sizes || [];
                    if (!sizes.length) return null;
                    const sizeStock = picked?.size_stock || {};
                    return (
                      <Select
                        value={item.variant || ""}
                        onChange={(e) => {
                          const items = [...form.items];
                          items[idx] = { ...item, variant: e.target.value };
                          setForm({ ...form, items });
                        }}
                        options={[
                          { value: "", label: t("invoices.sizeNone") },
                          ...sizes.map((size) => ({
                            value: size,
                            label: sizeStock[size] !== undefined ? `${size} · ${sizeStock[size]}` : size,
                          })),
                        ]}
                      />
                    );
                  })()}
                </div>
                <Input
                  value={item.description}
                  placeholder={t("invoices.description")}
                  onChange={(e) => {
                    const items = [...form.items];
                    items[idx] = { ...item, description: e.target.value };
                    setForm({ ...form, items });
                  }}
                />
                <Input
                  type="number"
                  value={item.qty}
                  onChange={(e) => {
                    const items = [...form.items];
                    items[idx] = { ...item, qty: Number(e.target.value) };
                    setForm({ ...form, items });
                  }}
                />
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <Input
                    type="number"
                    aria-label={locale === "ar" ? "سعر الوحدة" : "Unit price"}
                    value={item.unit_price}
                    onChange={(e) => {
                      const items = [...form.items];
                      items[idx] = { ...item, unit_price: Number(e.target.value) };
                      setForm({ ...form, items });
                    }}
                  />
                  {(() => {
                    // A price he changed at the counter stays changed, but the
                    // catalogue price stays visible beside it so he can see what
                    // the shelf says and put it back with one click.
                    const catalogue = Number(item.catalogue_price);
                    if (!Number.isFinite(catalogue) || catalogue <= 0) return null;
                    if (Math.abs(catalogue - Number(item.unit_price || 0)) < 0.005) return null;
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          const items = [...form.items];
                          items[idx] = { ...item, unit_price: catalogue };
                          setForm({ ...form, items });
                        }}
                        style={{
                          background: "none",
                          border: 0,
                          padding: 0,
                          cursor: "pointer",
                          fontSize: 11,
                          lineHeight: 1.2,
                          color: "var(--muted, #6b6780)",
                          textAlign: "start",
                          textDecoration: "underline",
                        }}
                        title={locale === "ar" ? "رجّع سعر الكتالوج" : "Reset to the catalogue price"}
                      >
                        {locale === "ar" ? `الكتالوج ${catalogue}` : `catalogue ${catalogue}`} · {locale === "ar" ? "رجّع" : "reset"}
                      </button>
                    );
                  })()}
                </div>
                <span className="amt">{money(Number(item.qty) * Number(item.unit_price), form.currency, locale)}</span>
                <button
                  className="icon-btn"
                  onClick={() => setForm({ ...form, items: form.items.filter((_: any, i: number) => i !== idx) })}
                  aria-label={t("common.delete")}
                >
                  <Icon name="trash" size={15} />
                </button>
              </div>
            ))}
          </div>
          <Button
            size="sm"
            variant="ghost"
            icon="plus"
            style={{ marginTop: 8 }}
            onClick={() => setForm({ ...form, items: [...form.items, { description: "", qty: 1, unit_price: 0, product_id: "", variant: "" }] })}
          >
            {t("invoices.addItem")}
          </Button>
          <p className="small muted" style={{ marginTop: 8 }}>{t("invoices.stockNote")}</p>
        </div>

        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-end", gap: 10, marginTop: 14 }}>
          <Field label={t("common.discount")}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <div style={{ display: "flex", border: "1px solid var(--line, #e6e3ee)", borderRadius: 10, overflow: "hidden" }}>
                {(["amount", "percent"] as const).map((kind) => {
                  const on = (form.discount_type || "amount") === kind;
                  return (
                    <button
                      key={kind}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setForm({ ...form, discount_type: kind })}
                      style={{
                        border: 0,
                        padding: "0 12px",
                        height: 34,
                        cursor: "pointer",
                        font: "inherit",
                        fontSize: 13,
                        fontWeight: on ? 700 : 500,
                        background: on ? "var(--ink, #1d1b26)" : "transparent",
                        color: on ? "#fff" : "inherit",
                      }}
                    >
                      {kind === "amount"
                        ? locale === "ar" ? "مبلغ" : "Amount"
                        : locale === "ar" ? "نسبة %" : "Percent %"}
                    </button>
                  );
                })}
              </div>
              <Input
                type="number"
                min={0}
                style={{ width: 110 }}
                aria-label={locale === "ar" ? "قيمة الخصم" : "Discount value"}
                value={form.discount_value ?? 0}
                onChange={(e) => setForm({ ...form, discount_value: Number(e.target.value) })}
              />
            </div>
          </Field>
          <Field label={t("invoices.taxRate")}>
            <Input
              type="number"
              min={0}
              style={{ width: 90 }}
              value={form.tax_rate}
              onChange={(e) => setForm({ ...form, tax_rate: Number(e.target.value) })}
            />
          </Field>
        </div>
        {disc.capped ? (
          <p className="small" style={{ color: "#b3261e", marginTop: 6 }}>
            {locale === "ar"
              ? `الخصم أكبر من الإجمالي، فاتحسب على الإجمالي كله: ${money(discountAmount, form.currency, locale)}`
              : `The discount is larger than the subtotal, so it was capped at ${money(discountAmount, form.currency, locale)}`}
          </p>
        ) : null}
        <Field label={t("invoices.notes")}>
          <Textarea value={form.notes || ""} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
        </Field>

        <div className="inv-totals" style={{ width: "100%" }}>
          <div className="row">
            <span className="muted">{t("common.subtotal")}</span>
            <span>{money(subtotal, form.currency, locale)}</span>
          </div>
          {discountAmount > 0 ? (
            <div className="row">
              <span className="muted">
                {t("common.discount")}
                {form.discount_type === "percent" ? ` (${disc.shownValue}%)` : ""}
              </span>
              <span>-{money(discountAmount, form.currency, locale)}</span>
            </div>
          ) : null}
          {Number(form.tax_rate) > 0 ? (
            <div className="row">
              <span className="muted">
                {t("common.tax")} ({form.tax_rate}%)
              </span>
              <span>{money(tax, form.currency, locale)}</span>
            </div>
          ) : null}
          <div className="row grand">
            <span>{t("common.total")}</span>
            <span>{money(total, form.currency, locale)}</span>
          </div>
        </div>
    </>
  );

  if (id) {
    if (!detail) return <Spinner label={t("common.loading")} />;
    const { invoice, items, totals } = detail;
    return (
      <>
        <div className="page-head">
          <div>
            <button className="btn btn-ghost btn-sm" onClick={() => navigate("/invoices")} style={{ marginBottom: 8 }}>
              <Icon name="chevronLeft" size={14} /> {t("invoices.title")}
            </button>
            <h1 className="page-title">{invoice.number}</h1>
            <p className="page-sub">
              {invoice.contact_name} · {fmtDate(invoice.issue_date, locale)}
            </p>
          </div>
          <div className="page-actions">
            <Pill tone={STATUS_TONE[invoice.status]}>{t(`invoices.${invoice.status}`)}</Pill>
            {invoice.status === "draft" && can("manage_finance") ? (
              <Button icon="send" onClick={() => setStatus(invoice.id, "sent")}>
                {t("invoices.markSent")}
              </Button>
            ) : null}
            {invoice.status === "sent" && can("manage_finance") ? (
              <Button icon="check" onClick={() => setStatus(invoice.id, "paid")}>
                {t("invoices.markPaid")}
              </Button>
            ) : null}
            <Button icon="download" loading={pdfBusy} onClick={() => exportPdf(detail)}>
              {t("invoices.downloadPdf")}
            </Button>
            <Button icon="link" loading={shareBusy} onClick={() => shareLink(invoice.id)}>
              {t("invoices.shareLink")}
            </Button>
            {invoice.public_token ? (
              <Button icon="close" variant="ghost" onClick={() => revokeLink(invoice.id)}>
                {t("invoices.revokeLink")}
              </Button>
            ) : null}
            <Button icon="mail" loading={sendBusy} onClick={() => sendInvoice(invoice.id)}>
              {t("invoices.sendEmail")}
            </Button>
            <Button icon="printer" onClick={() => print(invoice.id, "a4")}>
              {t("invoices.printA4")}
            </Button>
            <Button icon="printer" variant="primary" onClick={() => print(invoice.id, "thermal")}>
              {t("invoices.printThermal")}
            </Button>
            {directPrintSupported() ? (
              <>
                <Button icon="printer" loading={directBusy} onClick={() => printDirect(invoice.id)}>
                  {t("invoices.printThermalUsb")}
                </Button>
                <Button icon="drawer" variant="ghost" loading={drawerBusy} onClick={kickDrawer}>
                  {t("invoices.openDrawer")}
                </Button>
              </>
            ) : null}
            {/* An invoice created under the old 14% default keeps that rate until
                someone says so. This is the one-action way to clear it. */}
            {Number(invoice.tax_rate) > 0 && can("manage_finance") ? (
              <ConfirmButton
                icon="edit"
                variant="ghost"
                title={t("invoices.zeroTaxConfirm")}
                confirmLabel={t("invoices.zeroTax")}
                cancelLabel={t("common.back")}
                onConfirm={() => zeroTax(invoice.id)}
              >
                {t("invoices.zeroTax")}
              </ConfirmButton>
            ) : null}
            {invoice.status !== "void" && can("manage_finance") ? (
              <ConfirmButton
                icon="close"
                variant="ghost"
                title={t("invoices.voidConfirm")}
                confirmLabel={t("invoices.invoiceVoid")}
                cancelLabel={t("common.back")}
                onConfirm={() => voidInvoice(invoice.id)}
              >
                {t("invoices.invoiceVoid")}
              </ConfirmButton>
            ) : null}
            {can("delete_records") ? (
              <ConfirmButton
                icon="trash"
                variant="ghost"
                title={t("invoices.deleteConfirm")}
                confirmLabel={t("invoices.invoiceDelete")}
                cancelLabel={t("common.back")}
                onConfirm={() => removeInvoice(invoice.id)}
              >
                {t("invoices.invoiceDelete")}
              </ConfirmButton>
            ) : null}
          </div>
        </div>

        <div className="inv-sheet">
          <div className="inv-head">
            <div className="inv-brand">
              <Logo size={38} />
              <div>
                <strong>NEXORA</strong>
                <div className="small muted">NEXORA · شريكك التقني</div>
              </div>
            </div>
            <div className="inv-meta">
              <strong>{invoice.number}</strong>
              {t("invoices.issueDate")}: {fmtDate(invoice.issue_date, locale)}
              <br />
              {t("invoices.dueDate")}: {fmtDate(invoice.due_date, locale)}
            </div>
          </div>

          <div className="inv-parties">
            <div>
              <div className="inv-label">{t("invoices.from")}</div>
              <div style={{ fontSize: 13, lineHeight: 1.7 }}>
                <strong>NEXORA</strong>
                <br />
                {detail.settings.workspace_name}
                <br />
                Cairo, Egypt
                <br />
                {detail.settings.storefront_whatsapp}
              </div>
            </div>
            <div>
              <div className="inv-label">{t("invoices.billTo")}</div>
              <div style={{ fontSize: 13, lineHeight: 1.7 }}>
                {/* A deleted customer leaves these empty, and a lone "إلى" reads like
                    a broken card. */}
                <strong>{invoice.contact_name || "—"}</strong>
                <br />
                {invoice.company_name || ""}
                <br />
                {invoice.contact_email || ""}
                <br />
                {invoice.contact_phone || ""}
              </div>
            </div>
          </div>

          <table className="inv-table">
            <thead>
              <tr>
                <th>{t("invoices.description")}</th>
                <th className="num">{t("invoices.qty")}</th>
                <th className="num">{t("invoices.price")}</th>
                <th className="num">{t("common.amount")}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it: any) => (
                <tr key={it.id}>
                  <td>
                    {locale === "ar" && it.description_ar ? it.description_ar : it.description}
                    {it.product_id ? <span className="small muted"> · {t("invoices.fromStock")}</span> : null}
                    {it.variant ? <span className="small muted"> · {it.variant}</span> : null}
                  </td>
                  <td className="num">{it.qty}</td>
                  <td className="num">{money(it.unit_price, invoice.currency, locale)}</td>
                  <td className="num">{money(it.qty * it.unit_price, invoice.currency, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="inv-totals">
            <div className="row">
              <span className="muted">{t("common.subtotal")}</span>
              <span>{money(totals.subtotal, invoice.currency, locale)}</span>
            </div>
            {Number(invoice.discount) > 0 ? (
              <div className="row">
                <span className="muted">{t("common.discount")}</span>
                <span>-{money(invoice.discount, invoice.currency, locale)}</span>
              </div>
            ) : null}
            {Number(totals.tax) > 0 ? (
              <div className="row">
                <span className="muted">
                  {t("common.tax")} ({invoice.tax_rate}%)
                </span>
                <span>{money(totals.tax, invoice.currency, locale)}</span>
              </div>
            ) : null}
            <div className="row grand">
              <span>{t("common.total")}</span>
              <span>{money(totals.total, invoice.currency, locale)}</span>
            </div>
            {Number(detail.paid || 0) > 0 ? (
              <>
                <div className="row">
                  <span className="muted">{t("invoices.paidSoFar")}</span>
                  <span>{money(detail.paid, invoice.currency, locale)}</span>
                </div>
                <div className="row">
                  <span className="muted">{t("invoices.remaining")}</span>
                  <span>{money(detail.due || 0, invoice.currency, locale)}</span>
                </div>
              </>
            ) : null}
          </div>

          {invoice.notes ? (
            <div style={{ marginTop: 26, borderTop: "1px solid var(--line)", paddingTop: 14 }}>
              <div className="inv-label">{t("invoices.notes")}</div>
              <p className="small muted">{invoice.notes}</p>
            </div>
          ) : null}
        </div>

        <div className="card" style={{ marginTop: 14 }}>
          <h3 style={{ margin: "0 0 4px", fontSize: 15 }}>{t("invoices.payments")}</h3>
          <div className="small muted" style={{ marginBottom: 12 }}>
            {t("invoices.paidSoFar")}: {money(detail.paid || 0, invoice.currency, locale)} ·{" "}
            {t("invoices.remaining")}: {money(detail.due || 0, invoice.currency, locale)}
          </div>
          {(detail.payments || []).length === 0 ? (
            <div className="small muted">{t("invoices.noPayments")}</div>
          ) : (
            <div style={{ display: "grid", gap: 6, marginBottom: 12 }}>
              {(detail.payments || []).map((p: any) => (
                <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 10, borderTop: "1px solid var(--line)", paddingTop: 6 }}>
                  <span style={{ minWidth: 96 }}>{fmtDate(String(p.paid_at).slice(0, 10), locale)}</span>
                  <span className="muted small" style={{ minWidth: 60 }}>
                    {t(`invoices.payMethod${String(p.method || "cash").charAt(0).toUpperCase()}${String(p.method || "cash").slice(1)}`)}
                  </span>
                  <span className="muted small" style={{ flex: 1 }}>{p.note || ""}</span>
                  <strong>{money(p.amount, invoice.currency, locale)}</strong>
                  {can("manage_finance") && invoice.status !== "void" ? (
                    <ConfirmButton
                      icon="trash"
                      variant="ghost"
                      title={t("invoices.paymentDeleteConfirm")}
                      confirmLabel={t("invoices.paymentDelete")}
                      cancelLabel={t("common.back")}
                      onConfirm={() => removePayment(p.id)}
                    >
                      {t("invoices.paymentDelete")}
                    </ConfirmButton>
                  ) : null}
                </div>
              ))}
            </div>
          )}
          {invoice.status !== "void" && can("manage_finance") ? (
            <div style={{ display: "grid", gridTemplateColumns: "150px 170px 130px 1fr auto", gap: 10, alignItems: "end" }}>
              <Field label={t("invoices.paymentAmount")}>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={pay.amount}
                  placeholder={detail.due ? String(detail.due) : ""}
                  onChange={(e) => setPay({ ...pay, amount: e.target.value })}
                />
              </Field>
              <Field label={t("invoices.paymentDate")}>
                <Input type="date" dir="ltr" value={pay.paid_at} onChange={(e) => setPay({ ...pay, paid_at: e.target.value })} />
              </Field>
              <Field label={t("invoices.paymentMethod")}>
                <Select
                  value={pay.method}
                  onChange={(e) => setPay({ ...pay, method: e.target.value })}
                  options={[
                    { value: "cash", label: t("invoices.payMethodCash") },
                    { value: "card", label: t("invoices.payMethodCard") },
                    { value: "other", label: t("invoices.payMethodOther") },
                  ]}
                />
              </Field>
              <Field label={t("invoices.paymentNote")}>
                <Input value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} />
              </Field>
              <Button icon="check" variant="primary" loading={payBusy} onClick={addPayment}>
                {t("invoices.addPayment")}
              </Button>
            </div>
          ) : null}
        </div>

        <div className="card" style={{ marginTop: 14 }}>
          <Attachments entityType="invoice" entityId={invoice.id} title={t("attachments.title")} hint={t("attachments.hint")} />
        </div>
      </>
    );
  }

  // The till used to open as a sheet with an X in the corner. On a phone that is
  // the wrong shape for the screen he works in all day: it is a page now, with
  // the same header as every other screen, a back arrow to the archive, and the
  // two actions pinned where a thumb can reach them.
  if (till) {
    return (
      <>
        <div className="page-head">
          <div>
            <button className="btn btn-ghost btn-sm" onClick={() => navigate("/invoices")} style={{ marginBottom: 8 }}>
              <Icon name="chevronLeft" size={14} /> {t("invoices.title")}
            </button>
            <h1 className="page-title">{t("invoices.newTitle")}</h1>
            <p className="page-sub">{t("invoices.tillSub")}</p>
          </div>
        </div>
        {shift ? (
          <div className="till-shift">
            <div className="till-shift-head">
              <Icon name="drawer" size={15} />
              <strong>{t("drawer.title")}</strong>
              <span className="muted small">{fmtDate(shift.drawer?.day, locale)}</span>
            </div>
            <div className="till-shift-tiles">
              {["cash", "vodafone", "instapay"].map((m) => (
                <div className="till-shift-tile" key={m}>
                  <span>{methodLabel(m)}</span>
                  <strong>{money(Number(shift.totals?.[m] || 0), "EGP", locale)}</strong>
                </div>
              ))}
            </div>
          </div>
        ) : null}
        <div className="card" style={{ paddingBottom: 18 }}>{formFields}</div>
        {change > 0 ? (
          <div className="till-change">
            {t("invoices.changeDue")}: <strong>{money(change, form.currency || currency, locale)}</strong>
          </div>
        ) : null}
        <div className="till-bar">
          <div className="till-bar-total">
            <span>{t("common.total")}</span>
            <strong>{money(total, form.currency, locale)}</strong>
          </div>
          <div className="till-bar-actions">
            <Button variant="ghost" onClick={resetForm}>
              {t("common.clear")}
            </Button>
            <Button icon="printer" variant="primary" onClick={create}>
              {locale === "ar" ? "طبع" : "Print"}
            </Button>
          </div>
        </div>
      </>
    );
  }

  const counts = data?.counts ?? {};

  const allRows: any[] = data?.rows ?? [];
  const digits = (v: any) => String(v || "").replace(/[^0-9]/g, "");
  const needle = q.trim().toLowerCase();
  const needleDigits = digits(q);
  const shownRows = !needle
    ? allRows
    : allRows.filter((inv: any) => {
        const name = String(inv.contact_name || "").toLowerCase();
        const company = String(inv.company_name || "").toLowerCase();
        const number = String(inv.number || "").toLowerCase();
        const phone = digits(inv.contact_phone);
        // A phone typed with spaces, dashes or a country code still matches: only
        // the digits are compared, and only when there are enough of them to mean
        // a phone rather than a stray digit in a name.
        return (
          name.indexOf(needle) >= 0 ||
          company.indexOf(needle) >= 0 ||
          number.indexOf(needle) >= 0 ||
          (needleDigits.length >= 3 && phone.indexOf(needleDigits) >= 0)
        );
      });

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{t("invoices.title")}</h1>
          <p className="page-sub">{t("invoices.subtitle")}</p>
          {/* The counts are their own chips: gluing them onto the sentence with
              dots read as broken Arabic. */}
          <div className="count-chips">
            <span className="count-chip">{t("invoices.all")} {allRows.length}</span>
            <span className="count-chip chip-ok">{t("invoices.paid")} {counts.paid ?? 0}</span>
            <span className="count-chip chip-sent">{t("invoices.sent")} {counts.sent ?? 0}</span>
            {needle ? <span className="count-chip">{shownRows.length} / {allRows.length}</span> : null}
          </div>
        </div>
        <div className="page-actions">
          {/* An invoice is made at the till, never on this page: this is the
              archive. One labelled door, not a form. */}
          <Button icon="store" variant="primary" onClick={() => navigate("/pos")}>
            {t("invoices.makeAtTill")}
          </Button>
          <div style={{ width: 280 }}>
            <Input
              value={q}
              placeholder={t("invoices.searchPlaceholder")}
              onChange={(e) => setQ(e.target.value)}
              aria-label={t("invoices.searchPlaceholder")}
            />
          </div>
          <Button icon="download" onClick={() => api.download("/api/export/invoices.csv", "invoices.csv")}>
            {t("common.exportCsv")}
          </Button>

        </div>
      </div>

      <div className="table-card">
        {loading ? (
          <Spinner label={t("common.loading")} />
        ) : allRows.length === 0 ? (
          <EmptyState icon="invoices" title={t("invoices.empty")} />
        ) : shownRows.length === 0 ? (
          <EmptyState icon="invoices" title={t("invoices.searchEmpty")} />
        ) : (
          <table className="table table-stack">
            <thead>
              <tr>
                <th>{t("invoices.number")}</th>
                <th>{t("invoices.customer")}</th>
                <th>{t("invoices.issueDate")}</th>
                <th>{t("invoices.dueDate")}</th>
                <th>{t("invoices.status")}</th>
                <th style={{ textAlign: "end" }}>{t("common.total")}</th>
              </tr>
            </thead>
            <tbody>
              {shownRows.map((inv: any) => (
                <tr key={inv.id} onClick={() => navigate(`/invoices/${inv.id}`)}>
                  <td className="cell-strong">{inv.number}</td>
                  <td data-label={t("invoices.customer")}>
                    <div className="cell-name">
                      <strong>{inv.contact_name || "—"}</strong>
                      <span>{inv.company_name || ""}</span>
                    </div>
                  </td>
                  <td className="cell-muted" data-label={t("invoices.issueDate")}>{fmtDate(inv.issue_date, locale, { day: "numeric", month: "short" })}</td>
                  <td className="cell-muted" data-label={t("invoices.dueDate")}>{fmtDate(inv.due_date, locale, { day: "numeric", month: "short" })}</td>
                  <td data-label={t("invoices.status")}>
                    <Pill tone={STATUS_TONE[inv.status]}>{t(`invoices.${inv.status}`)}</Pill>
                  </td>
                  <td data-label={t("common.total")} style={{ textAlign: "end", fontWeight: 600 }}>{money(inv.total, inv.currency, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

    </>
  );
}
