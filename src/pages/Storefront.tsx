import React, { useEffect, useMemo, useState } from "react";
import { money } from "../api";
import { translate, type Locale } from "../i18n";
import { Icon, Logo } from "../ui";

type Colour = { name: string; name_ar?: string; hex?: string };
type Product = {
  id: string;
  code?: string;
  name: string;
  name_ar?: string;
  price: number;
  desc?: string;
  desc_ar?: string;
  stock?: number;
  sizes?: string[];
  colours?: Colour[];
  photos?: string[];
};
type CartLine = { key: string; product: Product; qty: number; size?: string; colour?: string };

export default function Storefront({ locale, setLocale }: { locale: Locale; setLocale: (l: Locale) => void }) {
  const t = (k: string) => translate(locale, k);
  const [config, setConfig] = useState<any>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [picks, setPicks] = useState<Record<string, { size?: string; colour?: string }>>({});
  const [cartOpen, setCartOpen] = useState(false);
  const [form, setForm] = useState({ name: "", email: "", phone: "", address: "", city: "", note: "" });
  const [busy, setBusy] = useState(false);
  const [placed, setPlaced] = useState<any>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = locale;
  }, [locale]);

  useEffect(() => {
    fetch("/api/public/storefront")
      .then((r) => r.json())
      .then(setConfig)
      .catch(() => setError("failed"));
  }, []);

  const accent = config?.accent || "#6D3BF5";
  const products: Product[] = config?.products ?? [];
  const total = useMemo(() => cart.reduce((s, l) => s + l.product.price * l.qty, 0), [cart]);

  const add = (p: Product) => {
    const pick = picks[p.id] || {};
    const size = p.sizes?.length ? pick.size || p.sizes[0] : undefined;
    const colour = p.colours?.length ? pick.colour || p.colours[0]?.name : undefined;
    const key = `${p.id}|${size || ""}|${colour || ""}`;
    setCart((prev) => {
      const found = prev.find((l) => l.key === key);
      if (found) return prev.map((l) => (l.key === key ? { ...l, qty: l.qty + 1 } : l));
      return [...prev, { key, product: p, qty: 1, size, colour }];
    });
    setCartOpen(true);
  };

  const submit = async () => {
    if (!form.name.trim() || !form.email.trim()) {
      setError(locale === "ar" ? "الاسم والبريد مطلوبان" : "Name and email are required");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/public/orders", {
        method: "POST",
        headers: { "content-type": "application/json", "x-nexora-key": config?.public_key || "" },
        body: JSON.stringify({
          customer: { name: form.name, email: form.email, phone: form.phone, address: form.address, city: form.city },
          items: cart.map((l) => ({
            product_id: l.product.id, code: l.product.code, name: l.product.name,
            qty: l.qty, price: l.product.price, size: l.size, colour: l.colour,
          })),
          note: form.note,
          currency: config?.currency || "EGP",
          channel: "storefront",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || "failed");
      setPlaced(data);
      setCart([]);
    } catch (e: any) {
      setError(locale === "ar" ? "تعذر إرسال الطلب. حاول مرة أخرى." : "Could not place the order. Try again.");
    } finally {
      setBusy(false);
    }
  };

  if (error === "failed") return <div style={{ padding: 60 }}>—</div>;

  return (
    <div className="store" style={{ ["--purple" as any]: accent }}>
      <div className="store-nav">
        <div className="store-brand">
          <Logo size={30} />
          <span>{config?.name || "NEXORA"}</span>
        </div>
        <div className="row" style={{ gap: 16 }}>
          <span className="lang-toggle">
            <button className={locale === "en" ? "active" : ""} onClick={() => setLocale("en")}>EN</button>
            <span>/</span>
            <button className={locale === "ar" ? "active" : ""} onClick={() => setLocale("ar")}>العربية</button>
          </span>
          <button className="btn btn-secondary btn-sm" onClick={() => setCartOpen(true)}>
            <Icon name="orders" size={15} />
            {t("storefront.cart")} {cart.length ? `(${cart.length})` : ""}
          </button>
        </div>
      </div>

      <div className="store-hero">
        <div>
          <div className="pill pill-purple" style={{ marginBottom: 16 }}>
            {config?.name || "NEXORA"}
          </div>
          <h1>{config?.tagline || "Software that earns its place."}</h1>
          <p>
            {locale === "ar"
              ? "كل طلب يتم من هنا يصل مباشرة إلى نظام إدارة العملاء، مع بيانات العميل وبنود الطلب."
              : "Every order placed here lands in the CRM, with the customer record and line items attached."}
          </p>
          <div className="row" style={{ gap: 10, marginTop: 22 }}>
            <a className="btn btn-primary" href="#products">
              {t("storefront.products")}
            </a>
            {config?.whatsapp ? (
              <a className="btn btn-secondary" href={`https://wa.me/${(config.whatsapp || "").replace(/[^\d]/g, "")}`} target="_blank" rel="noreferrer">
                <Icon name="whatsapp" size={15} /> {t("storefront.contact")}
              </a>
            ) : null}
          </div>
        </div>
        <div
          style={{
            borderRadius: 20,
            padding: 26,
            background: `linear-gradient(150deg, ${accent}18, ${accent}06)`,
            border: `1px solid ${accent}22`,
          }}
        >
          <div className="inv-label">{t("storefront.products")}</div>
          <div className="stack" style={{ gap: 12, marginTop: 12 }}>
            {products.slice(0, 3).map((p) => (
              <div key={p.id} className="spread" style={{ paddingBottom: 10, borderBottom: `1px solid ${accent}18` }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>{locale === "ar" && p.name_ar ? p.name_ar : p.name}</span>
                <span style={{ fontSize: 13, fontWeight: 600 }}>{money(p.price, config?.currency || "EGP", locale)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="store-grid" id="products">
        {products.length === 0 ? (
          <div className="store-empty">{t("storefront.empty")}</div>
        ) : null}
        {products.map((p, i) => {
          const photo = p.photos?.[0];
          const pick = picks[p.id] || {};
          return (
            <div className="product" key={p.id}>
              {photo ? (
                <div className="product-photo">
                  <img src={photo} alt={locale === "ar" && p.name_ar ? p.name_ar : p.name} loading="lazy" />
                </div>
              ) : (
                <div className="product-art">
                  <span className="pa-index">{String(i + 1).padStart(2, "0")}</span>
                  <span className="pa-name">{locale === "ar" && p.name_ar ? p.name_ar : p.name}</span>
                  <span className="pa-rule" style={{ background: accent }} />
                </div>
              )}
              <div className="product-body">
                <h3>{locale === "ar" && p.name_ar ? p.name_ar : p.name}</h3>
                <p>{locale === "ar" && p.desc_ar ? p.desc_ar : p.desc}</p>
                {p.sizes?.length ? (
                  <div className="pick-row">
                    <span className="pick-label">{t("storefront.size")}</span>
                    {p.sizes.map((s) => (
                      <button
                        key={s}
                        className={`chip ${pick.size === s ? "on" : ""}`}
                        onClick={() => setPicks({ ...picks, [p.id]: { ...pick, size: s } })}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                ) : null}
                {p.colours?.length ? (
                  <div className="pick-row">
                    <span className="pick-label">{t("storefront.colour")}</span>
                    {p.colours.map((c) => (
                      <button
                        key={c.name}
                        className={`chip ${pick.colour === c.name ? "on" : ""}`}
                        onClick={() => setPicks({ ...picks, [p.id]: { ...pick, colour: c.name } })}
                      >
                        <span className="swatch" style={{ background: c.hex || "#888" }} />
                        {locale === "ar" && c.name_ar ? c.name_ar : c.name}
                      </button>
                    ))}
                  </div>
                ) : null}
                <div className="spread" style={{ marginTop: 8 }}>
                  <span className="product-price">{money(p.price, config?.currency || "EGP", locale)}</span>
                  <button className="btn btn-primary btn-sm" onClick={() => add(p)}>
                    {t("storefront.addToCart")}
                  </button>
                </div>
                {typeof p.stock === "number" && p.stock <= 3 ? (
                  <div className="small muted" style={{ marginTop: 6 }}>
                    {p.stock > 0 ? `${t("storefront.onlyLeft")} ${p.stock}` : t("storefront.outOfStock")}
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      <div className="store-foot">
        <span>{t("storefront.poweredBy")}</span>
        <span>{config?.name}</span>
      </div>

      {cartOpen ? (
        <div className="cart-panel">
          <div className="thread-head">
            <div style={{ flex: 1 }}>
              <strong style={{ fontSize: 14 }}>{placed ? t("storefront.success") : t("storefront.checkoutTitle")}</strong>
              <div className="small muted">{cart.length} {t("storefront.items")}</div>
            </div>
            <button className="icon-btn" onClick={() => { setCartOpen(false); setPlaced(null); }}>
              <Icon name="close" size={17} />
            </button>
          </div>

          {placed ? (
            <div className="cart-body" style={{ alignItems: "center", justifyContent: "center", textAlign: "center", gap: 14 }}>
              <span className="empty-icon" style={{ width: 52, height: 52, borderRadius: 14 }}>
                <Icon name="checkCircle" size={24} />
              </span>
              <strong style={{ fontSize: 15 }}>{t("storefront.success")}</strong>
              <p className="small muted">{t("storefront.successBody")}</p>
              <div className="card" style={{ padding: "10px 16px" }}>
                <div className="small muted">{t("storefront.orderNumber")}</div>
                <strong style={{ fontSize: 15 }}>{placed.order_number}</strong>
              </div>
              <div className="small muted">{money(placed.total, config?.currency || "EGP", locale)}</div>
              <button className="btn btn-secondary btn-sm" onClick={() => { setPlaced(null); setCartOpen(false); }}>
                {t("storefront.backToShop")}
              </button>
            </div>
          ) : cart.length === 0 ? (
            <div className="cart-body" style={{ alignItems: "center", justifyContent: "center", textAlign: "center" }}>
              <p className="small muted">{t("storefront.emptyCart")}</p>
            </div>
          ) : (
            <>
              <div className="cart-body">
                {cart.map((l) => (
                  <div className="cart-line" key={l.key}>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontWeight: 600 }}>{locale === "ar" && l.product.name_ar ? l.product.name_ar : l.product.name}</div>
                      {l.size || l.colour ? (
                        <div className="small muted">{[l.size, l.colour].filter(Boolean).join(" / ")}</div>
                      ) : null}
                      <div className="qty">
                        {l.qty} × {money(l.product.price, config?.currency || "EGP", locale)}
                      </div>
                    </div>
                    <span style={{ fontWeight: 600 }}>{money(l.product.price * l.qty, config?.currency || "EGP", locale)}</span>
                    <button
                      className="icon-btn"
                      onClick={() => setCart((prev) => prev.filter((x) => x.key !== l.key))}
                      aria-label={t("storefront.remove")}
                    >
                      <Icon name="trash" size={14} />
                    </button>
                  </div>
                ))}

                <div style={{ borderTop: "1px solid var(--line)", paddingTop: 14, marginTop: 6 }} className="stack">
                  <div className="row" style={{ gap: 8 }}>
                    <input className="input" placeholder={t("storefront.yourName")} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                    <input className="input" placeholder={t("storefront.yourEmail")} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                  </div>
                  <input className="input" placeholder={t("storefront.yourPhone")} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
                  <div className="row" style={{ gap: 8 }}>
                    <input className="input" placeholder={t("storefront.address")} value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
                    <input className="input" placeholder={t("storefront.city")} value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
                  </div>
                  <input className="input" placeholder={t("orders.note")} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
                </div>
              </div>
              <div style={{ borderTop: "1px solid var(--line)", padding: 16 }}>
                <div className="spread" style={{ marginBottom: 12, fontWeight: 600 }}>
                  <span>{t("common.total")}</span>
                  <span>{money(total, config?.currency || "EGP", locale)}</span>
                </div>
                <button className="btn btn-primary" style={{ width: "100%" }} onClick={submit} disabled={busy}>
                  {busy ? t("storefront.placing") : t("storefront.placeOrder")}
                </button>
              </div>
            </>
          )}
          {error && error !== "failed" ? <div style={{ padding: "0 16px 16px", color: "var(--danger)", fontSize: 12 }}>{error}</div> : null}
        </div>
      ) : null}
    </div>
  );
}
