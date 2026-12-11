import React, { Suspense, createContext, lazy, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { api, PLACE_BASE } from "./api";
import { isRtl, translate, type Locale } from "./i18n";
import { Avatar, Button, Icon, Logo, Spinner, ToastHost, useClickOutside } from "./ui";
import Login from "./pages/Login";
import Overview from "./pages/Overview";
const Contacts = lazy(() => import("./pages/Contacts"));
const Leads = lazy(() => import("./pages/Leads"));
const Pipeline = lazy(() => import("./pages/Pipeline"));
const Conversations = lazy(() => import("./pages/Conversations"));
const Tasks = lazy(() => import("./pages/Tasks"));
const CalendarPage = lazy(() => import("./pages/Calendar"));
const Invoices = lazy(() => import("./pages/Invoices"));
const Places = lazy(() => import("./pages/Places"));
const InvoicePrint = lazy(() => import("./pages/InvoicePrint"));
const DrawerPage = lazy(() => import("./pages/DrawerPage"));
const Purchases = lazy(() => import("./pages/Purchases"));
const Users = lazy(() => import("./pages/Users"));
const LabelPrint = lazy(() => import("./pages/LabelPrint"));
const ShiftPrint = lazy(() => import("./pages/ShiftPrint"));
const Orders = lazy(() => import("./pages/Orders"));
const Products = lazy(() => import("./pages/Products"));
const POS = lazy(() => import("./pages/POS"));
const Staff = lazy(() => import("./pages/Staff"));
const Profile = lazy(() => import("./pages/Profile"));
const Settings = lazy(() => import("./pages/Settings"));
const Trash = lazy(() => import("./pages/Trash"));
import Storefront from "./pages/Storefront";
import InvoicePublic from "./pages/InvoicePublic";
import InviteAccept from "./pages/InviteAccept";

export type Boot = {
  me: any;
  users: any[];
  teams: any[];
  stages: any[];
  settings: Record<string, string>;
  demo: { seeded: boolean };
  rolePermissions: Record<string, string[]>;
};

type AppCtx = {
  boot: Boot;
  refresh: () => Promise<void>;
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: (key: string) => string;
  navigate: (to: string) => void;
  path: string;
  can: (perm: string) => boolean;
  currency: string;
};

export const Ctx = createContext<AppCtx | null>(null);
export const useApp = () => {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("no app context");
  return ctx;
};

// The menu is the first thing that shows a person's level. Each item names the
// permission it needs, and the server enforces the same permission on its data,
// so hiding a link is a convenience rather than the security.
const NAV: { key: string; path: string; icon: string; perm: string }[] = [
  { key: "overview", path: "/overview", icon: "overview", perm: "view_finance" },
  { key: "leads", path: "/leads", icon: "leads", perm: "view_finance" },
  { key: "contacts", path: "/contacts", icon: "contacts", perm: "view_all" },
  { key: "pipeline", path: "/pipeline", icon: "pipeline", perm: "view_finance" },
  { key: "conversations", path: "/conversations", icon: "conversations", perm: "view_finance" },
  { key: "tasks", path: "/tasks", icon: "tasks", perm: "view_finance" },
  { key: "calendar", path: "/calendar", icon: "calendar", perm: "view_finance" },
  { key: "pos", path: "/pos", icon: "store", perm: "edit_records" },
  { key: "invoices", path: "/invoices", icon: "invoices", perm: "edit_records" },
  { key: "purchases", path: "/purchases", icon: "orders", perm: "view_finance" },
  { key: "drawer", path: "/drawer", icon: "drawer", perm: "edit_records" },
  { key: "orders", path: "/orders", icon: "orders", perm: "view_finance" },
  { key: "products", path: "/products", icon: "store", perm: "view_finance" },
  { key: "users", path: "/users", icon: "users", perm: "manage_staff" },
  { key: "places", path: "/places", icon: "store", perm: "manage_staff" },
  { key: "trash", path: "/trash", icon: "trash", perm: "view_finance" },
];

function usePath() {
  // The same prefix the API uses: the app's routes are written as /invoices,
  // /pos and so on, so the place prefix is stripped before matching and put back
  // on when the address bar changes.
  const strip = (value: string) => (PLACE_BASE && value.startsWith(PLACE_BASE) ? value.slice(PLACE_BASE.length) || "/" : value);
  const [path, setPath] = useState(() => strip(window.location.pathname + window.location.search));
  useEffect(() => {
    const onPop = () => setPath(strip(window.location.pathname + window.location.search));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const navigate = useCallback((to: string) => {
    // Print views render outside the app shell; route to them with a real page
    // load so their standalone document never has to live inside the SPA tree.
    if (to.startsWith("/print/")) {
      window.location.assign(PLACE_BASE + to);
      return;
    }
    window.history.pushState({}, "", PLACE_BASE + to);
    setPath(to);
    window.scrollTo({ top: 0 });
  }, []);
  return { path, navigate };
}

function BrandBlock({ settings, t }: { settings: Record<string, string>; t: (k: string) => string }) {
  return (
    <div className="brand">
      <Logo size={34} />
      <div className="brand-text">
        <span className="brand-word">NEXORA</span>
        <span className="brand-sub">{t("brand.tagline")}</span>
      </div>
    </div>
  );
}

export default function App() {
  const [state, setState] = useState<"loading" | "setup" | "login" | "ready">("loading");
  const [boot, setBoot] = useState<Boot | null>(null);
  const [locale, setLocaleState] = useState<Locale>(() => (localStorage.getItem("nx_locale") as Locale) || "en");
  const { path, navigate } = usePath();

  const loadBoot = useCallback(async () => {
    const b = await api.get<Boot>("/api/bootstrap");
    setBoot(b);
    setState("ready");
    if (!localStorage.getItem("nx_locale")) {
      setLocaleState((b.settings.default_locale as Locale) || "en");
    }
    return b;
  }, []);

  useEffect(() => {
    (async () => {
      // One request answers "is this workspace set up", "am I signed in" and
      // "what is my boot payload", so the first paint waits on a single cold
      // start instead of two.
      const s = await api.get<{ needsSetup: boolean; signedIn: boolean; boot?: Boot }>("/api/session");
      if (s.needsSetup) return setState("setup");
      if (!s.signedIn || !s.boot) return setState("login");
      setBoot(s.boot);
      setState("ready");
      if (!localStorage.getItem("nx_locale")) {
        setLocaleState((s.boot.settings.default_locale as Locale) || "en");
      }
    })().catch(() => setState("login"));
  }, []);

  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    localStorage.setItem("nx_locale", l);
  }, []);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = isRtl(locale) ? "rtl" : "ltr";
  }, [locale]);

  // The brand colour saved in Settings themes the whole workspace, not only the storefront.
  useEffect(() => {
    const accent = (boot?.settings as any)?.storefront_accent as string | undefined;
    const root = document.documentElement;
    if (accent && /^#[0-9a-fA-F]{6}$/.test(accent)) {
      root.style.setProperty("--purple", accent);
      root.style.setProperty("--purple-tint", `color-mix(in srgb, ${accent} 10%, white)`);
      root.style.setProperty("--purple-tint-2", `color-mix(in srgb, ${accent} 18%, white)`);
      root.style.setProperty("--purple-deep", `color-mix(in srgb, ${accent} 62%, #12082b)`);
    }
  }, [boot?.settings?.storefront_accent]);

  const t = useCallback((key: string) => translate(locale, key), [locale]);

  // invoice print route renders on its own, with no app chrome
  if (path.startsWith("/print/invoice/")) {
    const printId = path.split("/print/invoice/")[1]?.split("?")[0] ?? "";
    return <InvoicePrint id={printId} />;
  }

  // every product's label on one sheet, same route family, no app chrome
  if (path === "/print/labels" || path.startsWith("/print/labels?")) {
    return <LabelPrint id="all" />;
  }

  // barcode label route renders on its own, with no app chrome
  if (path.startsWith("/print/label/")) {
    const labelId = path.split("/print/label/")[1]?.split("?")[0] ?? "";
    return <LabelPrint id={labelId} />;
  }

  // the shift report prints on its own, like an invoice does
  if (path.startsWith("/print/shift/")) {
    return <ShiftPrint />;
  }

  // public invoice link (no auth)
  if (path.startsWith("/i/")) {
    const token = path.split("/i/")[1]?.split("?")[0] ?? "";
    return (
      <ToastHost>
        <InvoicePublic token={token} />
      </ToastHost>
    );
  }

  // invitation acceptance (no auth)
  if (path.startsWith("/invite/")) {
    const token = path.split("/invite/")[1]?.split("?")[0] ?? "";
    return (
      <ToastHost>
        <InviteAccept token={token} />
      </ToastHost>
    );
  }

  // public storefront route (no auth)
  if (path.startsWith("/store")) {
    return (
      <ToastHost>
        <Storefront locale={locale} setLocale={setLocale} />
      </ToastHost>
    );
  }

  if (state === "loading") {
    return (
      <div className="boot-screen">
        <Logo size={44} />
        <Spinner />
      </div>
    );
  }

  if (state === "setup" || state === "login") {
    return (
      <ToastHost>
        <Login
          mode={state}
          onDone={async () => {
            const b = await loadBoot();
            if (!localStorage.getItem("nx_locale")) setLocale((b.settings.default_locale as Locale) || "en");
            navigate("/overview");
          }}
        />
      </ToastHost>
    );
  }

  if (!boot) return null;

  const perms = boot.me.permissions as string[];
  const can = (perm: string) => perms.includes(perm);
  const currency = boot.settings.currency || "EGP";

  const ctx: AppCtx = { boot, refresh: async () => { await loadBoot(); }, locale, setLocale, t, navigate, path, can, currency };

  return (
    <Ctx.Provider value={ctx}>
      <ToastHost>
        <Shell boot={boot} locale={locale} setLocale={setLocale} path={path} navigate={navigate} t={t} can={can} />
      </ToastHost>
    </Ctx.Provider>
  );
}

function NotificationsBell({ navigate, t }: { navigate: (p: string) => void; t: (k: string) => string }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ rows: any[]; counts: { unread: number } }>({ rows: [], counts: { unread: 0 } });
  const ref = useClickOutside<HTMLDivElement>(() => setOpen(false));

  const load = useCallback(() => {
    api.get<any>("/api/notifications").then(setData).catch(() => {});
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 60000);
    return () => clearInterval(timer);
  }, [load]);

  const openItem = async (row: any) => {
    try {
      await api.post("/api/notifications/read", { id: row.id });
    } catch {
      /* ignore */
    }
    setOpen(false);
    load();
    if (row.link) navigate(row.link);
  };

  return (
    <div className="bell-wrap" ref={ref}>
      <button className="icon-btn bell" aria-label={t("nav.notifications")} onClick={() => { setOpen((v) => !v); load(); }}>
        <Icon name="bell" size={17} />
        {data.counts?.unread > 0 ? <i /> : null}
      </button>
      {open ? (
        <div className="notif-menu">
          <div className="notif-head">
            <strong>{t("nav.notifications")}</strong>
            {data.counts?.unread ? (
              <button
                className="linkish small"
                onClick={async () => {
                  await api.post("/api/notifications/read", {});
                  load();
                }}
              >
                {t("notifications.markAll")}
              </button>
            ) : null}
          </div>
          {data.rows?.length ? (
            data.rows.slice(0, 12).map((row) => (
              <button key={row.id} className={`notif-item ${row.read ? "" : "unread"}`} onClick={() => openItem(row)}>
                <span className="notif-dot" />
                <span>
                  <strong>{t(`notif.${row.kind}`) !== `notif.${row.kind}` ? t(`notif.${row.kind}`) : row.title}</strong>
                  {row.body ? <em>{row.body}</em> : null}
                  <small>{new Date(row.created_at).toLocaleString(undefined, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</small>
                </span>
              </button>
            ))
          ) : (
            <div className="notif-empty">{t("notifications.empty")}</div>
          )}
        </div>
      ) : null}
    </div>
  );
}

function Shell({
  boot, locale, setLocale, path, navigate, t, can,
}: {
  boot: Boot; locale: Locale; setLocale: (l: Locale) => void; path: string;
  navigate: (p: string) => void; t: (k: string) => string; can: (p: string) => boolean;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [navOpen, setNavOpen] = useState(false);
  // On a phone the drawer covers the page, so it has to close itself whenever
  // the route changes, whatever was tapped to get there: a nav item, the
  // workspace card, or the settings button at the foot.
  useEffect(() => {
    setNavOpen(false);
  }, [path]);
  const menuRef = useClickOutside<HTMLDivElement>(() => setMenuOpen(false));
  const [counts, setCounts] = useState<{ unread: number; tasks: number }>({ unread: 0, tasks: 0 });

  useEffect(() => {
    api.get<any>("/api/overview").then((o) => setCounts({ unread: o.totals.unread, tasks: o.totals.tasks_open })).catch(() => {});
  }, [path]);

  const cleanPath = path.split("?")[0];
  const segments = cleanPath.split("/").filter(Boolean);
  const root = segments[0] || "overview";
  const pageLabel = t(`nav.${root === "profile" ? "profile" : root}`) || root;

  const timezone = boot.settings.timezone || "Africa/Cairo";
  const timezoneLabel = timezone === "Africa/Cairo" ? (locale === "ar" ? "القاهرة، مصر · GMT+2" : "Cairo, Egypt · GMT+2") : timezone;

  const me = boot.me;

  // Signing out ends the session on the server, then lands on the login screen.
  const signOut = async () => {
    try {
      await api.post("/api/auth/logout");
    } finally {
      window.location.href = "/";
    }
  };

  return (
    <div className="app">
      <div className={`nav-scrim ${navOpen ? "show" : ""}`} onClick={() => setNavOpen(false)} aria-hidden="true" />
      <aside className={`sidebar ${navOpen ? "open" : ""}`}>
        <BrandBlock settings={boot.settings} t={t} />
        <button className="sidebar-search" onClick={() => setSearchOpen(true)}>
          <Icon name="search" size={16} />
          <span>{t("nav.search")}</span>
          <kbd>⌘K</kbd>
        </button>

        <div className="nav-label">{t("nav.workspace")}</div>
        <nav className="nav">
          {NAV.filter((item) => can(item.perm)).map((item) => {
            const active = root === item.path.slice(1) || (item.key === "conversations" && root === "conversations");
            const badge =
              item.key === "conversations" ? counts.unread : item.key === "tasks" ? counts.tasks : 0;
            return (
              <button key={item.key} className={`nav-item ${active ? "active" : ""}`} onClick={() => { navigate(item.path); setNavOpen(false); }}>
                <Icon name={item.icon} size={17} />
                <span>{t(`nav.${item.key}`)}</span>
                {badge > 0 ? <em className="nav-badge">{badge}</em> : null}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-foot">
          <button className="plan-card" onClick={() => navigate("/settings")}>
            <strong>{locale === "ar" ? "مبني للمرحلة القادمة." : "Built for your next stage."}</strong>
            <span>
              {boot.settings.workspace_plan} {locale === "ar" ? "·" : "plan ·"} {boot.users.length}{" "}
              {locale === "ar" ? "أعضاء" : "members"}
            </span>
            <em>
              {locale === "ar" ? "إدارة مساحة العمل" : "Manage workspace"} <Icon name="arrowUpRight" size={12} />
            </em>
          </button>

          {can("manage_settings") ? <button className={`nav-item ${root === "settings" ? "active" : ""}`} onClick={() => navigate("/settings")}>
            <Icon name="settings" size={17} />
            <span>{t("nav.settings")}</span>
          </button> : null}

          <div className="user-block" ref={menuRef}>
            <button className="user-btn" onClick={() => setMenuOpen((v) => !v)}>
              <Avatar name={me.name} hue={me.hue} size={32} />
              <div className="user-meta">
                <strong>{me.name}</strong>
                <span className="role-line">
                  {me.role === "admin"
                    ? t("users.roleAdmin")
                    : me.role === "owner"
                    ? t("users.roleOwner")
                    : t("users.roleSales")}
                </span>
              </div>
              <Icon name="chevronDown" size={14} />
            </button>
            {menuOpen ? (
              <div className="user-menu">
                <button onClick={() => { setMenuOpen(false); navigate("/profile"); }}>
                  <Icon name="leads" size={15} /> {t("nav.profile")}
                </button>
                <button onClick={() => { setMenuOpen(false); navigate("/settings"); }}>
                  <Icon name="settings" size={15} /> {t("nav.settings")}
                </button>
                <button onClick={signOut}>
                  <Icon name="logout" size={15} /> {t("common.signOut")}
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </aside>

      <div className="main">
        <div className="mobile-bar">
          <button className="icon-btn" aria-label={t("nav.menu")} onClick={() => setNavOpen(true)}>
            <Icon name="more" size={18} />
          </button>
          <div className="mb-title">
            <span>{boot.settings.workspace_name}</span>
            <strong>{pageLabel}</strong>
          </div>
          <div className="lang-toggle" style={{ marginInlineStart: "auto" }}>
            <button className={locale === "en" ? "active" : ""} onClick={() => setLocale("en")}>EN</button>
            <span>/</span>
            <button className={locale === "ar" ? "active" : ""} onClick={() => setLocale("ar")}>عربي</button>
          </div>
          <button className="icon-btn" aria-label={t("common.signOut")} onClick={signOut}>
            <Icon name="logout" size={17} />
          </button>
        </div>

        <header className="topbar">
          <div className="crumbs">
            <span>{boot.settings.workspace_name}</span>
            <i>/</i>
            <strong>{pageLabel}</strong>
          </div>
          <div className="topbar-right">
            <span className="tz">
              <Icon name="globe" size={14} /> {timezoneLabel}
            </span>
            <div className="lang-toggle">
              <button className={locale === "en" ? "active" : ""} onClick={() => setLocale("en")}>EN</button>
              <span>/</span>
              <button className={locale === "ar" ? "active" : ""} onClick={() => setLocale("ar")}>العربية</button>
            </div>
            <NotificationsBell navigate={navigate} t={t} />
            {/* Sign out from the header, not buried in a menu. */}
            <button className="icon-btn" title={t("common.signOut")} aria-label={t("common.signOut")} onClick={signOut}>
              <Icon name="logout" size={17} />
            </button>
          </div>
        </header>


        <main className="page">
          <Suspense fallback={<div style={{ padding: 40 }}><Spinner label={t("common.loading")} /></div>}>
            {/* Keyed on the route so every screen arrives with the same short
                lift-and-settle. It is the only motion in the app that plays
                without being asked, so it stays quick and quiet. */}
            <div className="page-enter" key={path.split("?")[0]}>
              <Routes path={path} navigate={navigate} boot={boot} can={can} />
            </div>
          </Suspense>
        </main>
      </div>

      {searchOpen ? <CommandPalette onClose={() => setSearchOpen(false)} navigate={navigate} t={t} /> : null}
    </div>
  );
}


function Routes({ path, navigate, boot, can }: { path: string; navigate: (p: string) => void; boot: Boot; can: (p: string) => boolean }) {
  const clean = path.split("?")[0];
  if (clean.startsWith("/print/invoice/")) {
    const id = clean.replace("/print/invoice/", "");
    return <InvoicePrint id={id} />;
  }
  if (clean === "/print/labels") {
    return <LabelPrint id="all" />;
  }
  if (clean.startsWith("/print/label/")) {
    const id = clean.replace("/print/label/", "");
    return <LabelPrint id={id} />;
  }
  if (clean.startsWith("/print/shift/")) {
    return <ShiftPrint />;
  }
  const parts = clean.split("/").filter(Boolean);
  switch (parts[0]) {
    case "leads":
      return <Leads />;
    case "contacts":
      return <Contacts />;
    case "pipeline":
      return <Pipeline />;
    case "conversations":
      return <Conversations id={parts[1]} />;
    case "tasks":
      return <Tasks />;
    case "calendar":
      return <CalendarPage />;
    // الكاشير and فاتورة جديدة are the same screen now: the nav item opens the
    // till, which is the new-invoice form. The old cashier page is gone from the
    // routes but /pos still resolves, so no bookmark or link 404s.
    case "pos":
      return <Invoices key="till" till />;
    case "invoices":
      return <Invoices key="archive" id={parts[1]} />;
    case "purchases":
      return <Purchases />;
    case "users":
      return <Users />;
    case "places":
      return <Places />;
    case "drawer":
      return <DrawerPage />;
    case "orders":
      return <Orders />;
    case "products":
      return <Products />;
    case "staff":
      return <Staff />;
    case "profile":
      return <Profile />;
    case "settings":
      return <Settings />;
    case "trash":
      return <Trash />;
    default:
      return <Overview navigate={navigate} />;
  }
}

function CommandPalette({ onClose, navigate, t }: { onClose: () => void; navigate: (p: string) => void; t: (k: string) => string }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<any[]>([]);
  const inputRef = React.useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  useEffect(() => {
    if (q.trim().length < 2) {
      setResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const [contacts, deals] = await Promise.all([
          api.get<any>(`/api/contacts?q=${encodeURIComponent(q)}&pageSize=5`),
          api.get<any>("/api/deals"),
        ]);
        const dealHits = (deals.rows as any[])
          .filter((d) => d.title.toLowerCase().includes(q.toLowerCase()) || (d.company_name || "").toLowerCase().includes(q.toLowerCase()))
          .slice(0, 5)
          .map((d) => ({ kind: "deal", id: d.id, label: d.title, sub: d.company_name, path: "/pipeline" }));
        setResults([
          ...(contacts.rows as any[]).map((c) => ({ kind: "contact", id: c.id, label: c.name, sub: c.company_name, path: "/contacts" })),
          ...dealHits,
        ]);
      } catch {
        setResults([]);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [q]);
  return (
    <div className="palette-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette">
        <div className="palette-input">
          <Icon name="search" size={18} />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("nav.search")} />
          <kbd>esc</kbd>
        </div>
        <div className="palette-results">
          {results.length === 0 ? (
            <div className="palette-hint">{q ? t("common.noResults") : t("nav.search")}</div>
          ) : (
            results.map((r) => (
              <button
                key={`${r.kind}-${r.id}`}
                onClick={() => {
                  navigate(r.path);
                  onClose();
                }}
              >
                <Icon name={r.kind === "deal" ? "pipeline" : "contacts"} size={15} />
                <span>{r.label}</span>
                <em>{r.sub}</em>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
