import React, { useEffect, useMemo, useRef, useState } from "react";
import { api, fmtDate } from "../api";
import { useApp } from "../App";
import { Button, ConfirmButton, Field, Icon, Input, Modal, Pill, Spinner, useToast } from "../ui";

// الأماكن: every place is its own space — its own database, its own people, its
// own name and logo — and a place cannot see another place's anything. This is
// the only screen that knows more than one of them exists, so it is admin only
// and it answers only on the original workspace.
type Place = {
  id: string;
  slug: string;
  name: string;
  logo: string;
  status: string;
  created_at: string;
  link: string;
};

const copy = (locale: string) =>
  locale === "ar"
    ? {
        title: "الأماكن",
        sub: "كل محل مساحة لوحده: قاعدة بيانات لوحدها، ناس لوحدهم، اسم ولوغو بتاعه، ومحدش بيشوف حاجة عند التاني.",
        add: "إضافة مكان",
        empty: "لسه مفيش مكان تاني. أول مكان بتضيفه بيبدأ فاضي تماماً.",
        emptyHint: "الاسم، اللوغو، وأول واحد يدخل عليه — وبس.",
        name: "اسم المحل",
        nameHint: "الاسم اللي هيطلع على الفواتير وعلى الإيصالات.",
        slug: "الرابط",
        slugHint: "حروف إنجليزي صغيرة وأرقام وشرطات. هو اللي هيبقى في اللينك.",
        logo: "اللوغو",
        logoHint: "صورة PNG أو JPG. بتطلع في الإيصال وفي القايمة دي.",
        address: "العنوان",
        addressHint: "اختياري. بيطلع تحت الإيصال بدل أي عنوان تاني.",
        phone: "التليفون",
        phoneHint: "اختياري. بيطلع تحت الإيصال.",
        adminName: "اسم أول واحد يدخل",
        adminEmail: "إيميله",
        password: "كلمة المرور",
        passwordHint: "كلمة المرور 10 حروف على الأقل، وفيها حرف ورقم.",
        create: "افتح المكان",
        created: "اتفتح",
        open: "افتح اللينك",
        copied: "اللينك اتنسخ",
        remove: "امسح المكان",
        removeConfirm: "المكان ده وه بياناته هيتمسحوا خالص. مفيش رجوع.",
        removeDone: "المكان اتمسح",
        saved: "المكان اتفتح",
        required: "كمّل الاسم والرابط واسم أول واحد وإيميله وكلمة المرور.",
        logoBig: "الصورة كبيرة. اختار صورة أقل من ٣٠٠ كيلو.",
        users: "الأماكن",
      }
    : {
        title: "Places",
        sub: "Each shop is its own space: its own database, its own people, its own name and logo. No place can see another place's anything.",
        add: "Add a place",
        empty: "No other place yet. The first one you add starts completely empty.",
        emptyHint: "A name, a logo, and the first person who signs in. That is all.",
        name: "Shop name",
        nameHint: "The name that goes on invoices and receipts.",
        slug: "Link",
        slugHint: "Lowercase letters, digits and dashes. This is what the link carries.",
        logo: "Logo",
        logoHint: "PNG or JPG. It shows on the receipt and in this list.",
        address: "Address",
        addressHint: "Optional. Prints under the receipt instead of any other address.",
        phone: "Phone",
        phoneHint: "Optional. Prints under the receipt.",
        adminName: "First person's name",
        adminEmail: "Their email",
        password: "Password",
        passwordHint: "At least 10 characters, with a letter and a digit.",
        create: "Open the place",
        created: "Opened",
        open: "Open the link",
        copied: "Link copied",
        remove: "Delete place",
        removeConfirm: "This place and all of its data are deleted for good. There is no undo.",
        removeDone: "Place deleted",
        saved: "Place created",
        required: "Fill in the name, the link, the first person's name, their email and a password.",
        logoBig: "That image is too big. Choose one under 300 KB.",
        users: "Places",
      };

export default function Places() {
  const { locale, t } = useApp();
  const toast = useToast();
  const c = copy(locale);
  const [rows, setRows] = useState<Place[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: "", slug: "", logo: "", address: "", phone: "", adminName: "", adminEmail: "", password: "" });
  const [showPw, setShowPw] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const load = () => {
    setLoading(true);
    api
      .get<{ places: Place[] }>("/api/places")
      .then((r) => setRows(r.places || []))
      .catch(() => setRows([]))
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  // The link is derived from the name as he types it, so he never has to think
  // about what a slug is. He can still change it.
  const suggested = useMemo(
    () =>
      form.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 32),
    [form.name]
  );
  const slug = form.slug || suggested;

  const pickLogo = (file?: File | null) => {
    if (!file) return;
    if (file.size > 300_000) {
      toast.push(c.logoBig, "error");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setForm((f) => ({ ...f, logo: String(reader.result || "") }));
    reader.readAsDataURL(file);
  };

  const create = async () => {
    if (!form.name.trim() || !slug || !form.adminName.trim() || !form.adminEmail.includes("@") || form.password.length < 10) {
      toast.push(c.required, "error");
      return;
    }
    setBusy(true);
    try {
      await api.post("/api/places", {
        name: form.name.trim(),
        slug,
        logo: form.logo,
        address: form.address,
        phone: form.phone,
        adminName: form.adminName.trim(),
        adminEmail: form.adminEmail.trim(),
        password: form.password,
      });
      toast.push(c.saved, "ok");
      setOpen(false);
      setForm({ name: "", slug: "", logo: "", address: "", phone: "", adminName: "", adminEmail: "", password: "" });
      load();
    } catch (e: any) {
      const code = String(e?.code || "");
      const message =
        code === "slug_taken"
          ? locale === "ar" ? "الرابط ده مستخدم." : "That link is taken."
          : code === "slug_invalid"
          ? locale === "ar" ? "الرابط لازم حروف إنجليزي صغيرة وأرقام وشرطات." : "The link must be lowercase letters, digits and dashes."
          : code === "slug_reserved"
          ? locale === "ar" ? "الرابط ده محجوز للنظام." : "That link is reserved."
          : code === "password_too_short"
          ? c.passwordHint
          : locale === "ar" ? "مقدرناش نفتح المكان. جرّب تاني." : "Could not open the place. Try again.";
      toast.push(message, "error");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (place: Place) => {
    try {
      await api.del(`/api/places/${place.slug}`);
      toast.push(c.removeDone, "ok");
      load();
    } catch {
      toast.push(t("error.generic"), "error");
    }
  };

  const copyLink = async (link: string) => {
    try {
      await navigator.clipboard.writeText(link);
      toast.push(c.copied, "ok");
    } catch {
      /* the link is on screen anyway */
    }
  };

  return (
    <>
      <div className="page-head">
        <div>
          <h1 className="page-title">{c.title}</h1>
          <p className="page-sub">{c.sub}</p>
        </div>
        <div className="page-actions">
          <Button icon="plus" variant="primary" onClick={() => setOpen(true)}>
            {c.add}
          </Button>
        </div>
      </div>

      {loading ? (
        <Spinner label={t("common.loading")} />
      ) : rows.length === 0 ? (
        <div className="card">
          <div className="empty">
            <span className="empty-icon">
              <Icon name="store" size={22} />
            </span>
            <strong>{c.empty}</strong>
            <p>{c.emptyHint}</p>
          </div>
        </div>
      ) : (
        <div className="places-grid">
          {rows.map((place) => (
            <div className="place-card" key={place.id}>
              <div className="place-head">
                {place.logo ? (
                  <img className="place-logo" src={place.logo} alt="" />
                ) : (
                  <span className="place-logo place-logo-empty">{place.name.slice(0, 1)}</span>
                )}
                <div className="place-title">
                  <strong>{place.name}</strong>
                  <span dir="ltr">{place.link.replace(/^https?:\/\//, "")}</span>
                </div>
                <Pill tone={place.status === "active" ? "ok" : "soft"}>
                  {place.status === "active" ? (locale === "ar" ? "شغال" : "Live") : place.status}
                </Pill>
              </div>
              <div className="place-foot">
                <span className="small muted">
                  {c.created} {fmtDate(place.created_at, locale as any, { day: "numeric", month: "short", year: "numeric" })}
                </span>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <Button icon="link" variant="ghost" onClick={() => copyLink(place.link)}>
                    {c.open}
                  </Button>
                  <a className="btn btn-ghost" href={place.link} target="_blank" rel="noreferrer">
                    <Icon name="arrowUpRight" size={14} />
                  </a>
                  <ConfirmButton
                    icon="trash"
                    variant="ghost"
                    title={c.removeConfirm}
                    confirmLabel={c.remove}
                    cancelLabel={t("common.cancel")}
                    onConfirm={() => remove(place)}
                  >
                    {c.remove}
                  </ConfirmButton>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={c.add}
        subtitle={locale === "ar" ? "المكان بيبدأ فاضي: مفيش أصناف ومفيش فواتير." : "The place starts empty: no products and no invoices."}
        width={560}
        footer={
          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button icon="check" variant="primary" loading={busy} onClick={create}>
              {c.create}
            </Button>
          </div>
        }
      >
        <div className="form-grid form-grid-1">
          <Field label={c.name} hint={c.nameHint}>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
          </Field>
          <Field label={c.slug} hint={c.slugHint}>
            <Input
              dir="ltr"
              value={slug}
              onChange={(e) => setForm({ ...form, slug: e.target.value.toLowerCase() })}
              placeholder="omar-effendi"
            />
          </Field>
          <Field label={c.logo} hint={c.logoHint}>
            <div className="place-logo-pick">
              {form.logo ? <img src={form.logo} alt="" className="place-logo" /> : <span className="place-logo place-logo-empty">?</span>}
              <Button variant="ghost" icon="upload" onClick={() => fileRef.current?.click()}>
                {locale === "ar" ? "اختار صورة" : "Choose an image"}
              </Button>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                style={{ display: "none" }}
                onChange={(e) => pickLogo(e.target.files?.[0])}
              />
            </div>
          </Field>
          <Field label={c.address} hint={c.addressHint}>
            <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
          </Field>
          <Field label={c.phone} hint={c.phoneHint}>
            <Input dir="ltr" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </Field>
          <Field label={c.adminName}>
            <Input value={form.adminName} onChange={(e) => setForm({ ...form, adminName: e.target.value })} />
          </Field>
          <Field label={c.adminEmail}>
            <Input dir="ltr" type="email" value={form.adminEmail} onChange={(e) => setForm({ ...form, adminEmail: e.target.value })} />
          </Field>
          <Field label={c.password} hint={c.passwordHint}>
            <div className="pw-wrap">
              <Input
                dir="ltr"
                type={showPw ? "text" : "password"}
                autoComplete="new-password"
                value={form.password}
                onChange={(e) => setForm({ ...form, password: e.target.value })}
              />
              <button type="button" className="pw-eye" onClick={() => setShowPw(!showPw)} aria-label={t("users.showPassword")}>
                {showPw ? "🙈" : "👁"}
              </button>
            </div>
          </Field>
        </div>
      </Modal>
    </>
  );
}
