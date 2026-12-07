// Synthetic demo dataset. Every row carries is_demo = 1 and every address uses
// example.com so nothing can be mistaken for a real customer record.
import type { Stmt } from "./db";

type Row = Record<string, unknown>;

const iso = (d: Date) => d.toISOString();
const daysAgo = (n: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - n);
  return d;
};
const daysAhead = (n: number) => daysAgo(-n);
const at = (d: Date, hour: number, minute = 0) => {
  const x = new Date(d);
  x.setUTCHours(hour - 3, minute, 0, 0); // Cairo is UTC+3 in this window
  return x;
};
const pick = <T,>(arr: T[], i: number) => arr[i % arr.length];

export function buildSeed(ownerId: string, demoPasswordHash: string): Stmt[] {
  const out: Stmt[] = [];
  const ins = (table: string, row: Row) => {
    const keys = Object.keys(row);
    out.push({
      sql: `INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`,
      params: keys.map((k) => row[k] ?? null),
    });
  };
  const id = (p: string, n: number) => `${p}_d${String(n).padStart(3, "0")}`;
  const now = new Date();
  const nowIso = iso(now);

  // ── Teams ────────────────────────────────────────────────────────────────
  const teams = [
    { id: "team_growth", name: "Growth", name_ar: "النمو", focus: "Inbound & SMB" },
    { id: "team_enterprise", name: "Enterprise", name_ar: "الشركات الكبرى", focus: "Key accounts" },
    { id: "team_success", name: "Client Success", name_ar: "نجاح العملاء", focus: "Retention & renewals" },
  ];
  for (const t of teams) ins("teams", { ...t, created_at: iso(daysAgo(220)) });

  // ── Staff ────────────────────────────────────────────────────────────────
  const staff = [
    { name: "Salma Adel", name_ar: "سلمى عادل", role: "manager", title: "Growth Lead", title_ar: "قائدة النمو", team_id: "team_growth", manager_id: ownerId, quota: 420000, hue: 268 },
    { name: "Omar Hassan", name_ar: "عمر حسن", role: "manager", title: "Enterprise Lead", title_ar: "قائد الشركات", team_id: "team_enterprise", manager_id: ownerId, quota: 560000, hue: 246 },
    { name: "Mariam Ashraf", name_ar: "مريم أشرف", role: "manager", title: "Client Success Lead", title_ar: "قائدة نجاح العملاء", team_id: "team_success", manager_id: ownerId, quota: 380000, hue: 292 },
    { name: "Youssef Amin", name_ar: "يوسف أمين", role: "agent", title: "Account Executive", title_ar: "مسؤول حسابات", team_id: "team_enterprise", manager_id: "usr_d004", quota: 260000, hue: 214 },
    { name: "Hana Mostafa", name_ar: "هنا مصطفى", role: "agent", title: "Account Executive", title_ar: "مسؤولة حسابات", team_id: "team_growth", manager_id: "usr_d003", quota: 220000, hue: 330 },
    { name: "Karim Fathy", name_ar: "كريم فتحي", role: "agent", title: "Sales Development Rep", title_ar: "مندوب تطوير مبيعات", team_id: "team_growth", manager_id: "usr_d003", quota: 160000, hue: 176 },
    { name: "Nour Khaled", name_ar: "نور خالد", role: "agent", title: "Customer Success Manager", title_ar: "مديرة نجاح العملاء", team_id: "team_success", manager_id: "usr_d005", quota: 180000, hue: 306 },
    { name: "Dina Tarek", name_ar: "دينا طارق", role: "agent", title: "Support Specialist", title_ar: "أخصائية دعم", team_id: "team_success", manager_id: "usr_d005", quota: 90000, hue: 156 },
    { name: "Ahmed Sherif", name_ar: "أحمد شريف", role: "viewer", title: "Finance Analyst", title_ar: "محلل مالي", team_id: "team_enterprise", manager_id: ownerId, quota: 0, hue: 28 },
  ];
  staff.forEach((s, i) => {
    ins("users", {
      id: id("usr", i + 3),
      name: s.name,
      name_ar: s.name_ar,
      email: `${s.name.toLowerCase().replace(/[^a-z]+/g, ".")}@example.com`,
      password_hash: demoPasswordHash,
      role: s.role,
      title: s.title,
      title_ar: s.title_ar,
      team_id: s.team_id,
      manager_id: s.manager_id,
      quota_monthly: s.quota,
      status: "active",
      phone: `+20 1${(i % 3) + 1} ${String(200 + i * 7).padStart(3, "0")} ${String(4000 + i * 137).slice(0, 4)}`,
      hue: s.hue,
      created_at: iso(daysAgo(200 - i * 9)),
      is_demo: 1,
    });
  });
  // team leads point at their real ids
  out.push({ sql: "UPDATE teams SET lead_id = ? WHERE id = ?", params: ["usr_d003", "team_growth"] });
  out.push({ sql: "UPDATE teams SET lead_id = ? WHERE id = ?", params: ["usr_d004", "team_enterprise"] });
  out.push({ sql: "UPDATE teams SET lead_id = ? WHERE id = ?", params: ["usr_d005", "team_success"] });

  const owners = [ownerId, "usr_d003", "usr_d004", "usr_d005", "usr_d006", "usr_d007", "usr_d008"];

  // ── Companies ────────────────────────────────────────────────────────────
  const companies = [
    ["Nile Commerce", "نايل كوميرس", "Retail", "50-200", "Cairo", "nilecommerce.example.com"],
    ["Forma Studio", "فورما ستوديو", "Design", "10-50", "Giza", "formastudio.example.com"],
    ["Bloom Clinics", "بلوم كلينكس", "Healthcare", "50-200", "Cairo", "bloomclinics.example.com"],
    ["Urban Roots", "أوربان روتس", "Real Estate", "200-500", "New Cairo", "urbanroots.example.com"],
    ["Casa Living", "كازا ليفينج", "Furniture", "10-50", "Alexandria", "casaliving.example.com"],
    ["Peak Ventures", "بيك فينتشرز", "Investment", "10-50", "Cairo", "peakventures.example.com"],
    ["Olive Foods", "أوليف فودز", "F&B", "200-500", "6th of October", "olivefoods.example.com"],
    ["Delta Logistics", "دلتا لوجيستيكس", "Logistics", "500+", "Port Said", "deltalogistics.example.com"],
    ["Cairo Craft", "كايرو كرافت", "Manufacturing", "50-200", "10th of Ramadan", "cairobcraft.example.com"],
    ["Atlas Retail Group", "أطلس ريتيل", "Retail", "500+", "Cairo", "atlasretail.example.com"],
  ];
  companies.forEach((c, i) => {
    ins("companies", {
      id: id("cmp", i + 1),
      name: c[0],
      industry: c[2],
      size: c[3],
      city: c[4],
      country: "Egypt",
      domain: c[5],
      owner_id: pick(owners, i),
      created_at: iso(daysAgo(180 - i * 11)),
      is_demo: 1,
    });
    out.push({ sql: "UPDATE companies SET name_ar = ? WHERE id = ?", params: [c[1], id("cmp", i + 1)] });
  });

  // ── Contacts ─────────────────────────────────────────────────────────────
  const people: [string, string, string, string][] = [
    ["Nour Khaled", "نور خالد", "Head of Growth", "مديرة النمو"],
    ["Hana Mostafa", "هنا مصطفى", "Managing Director", "المدير التنفيذي"],
    ["Dina Tarek", "دينا طارق", "Founder", "المؤسسة"],
    ["Ahmed Sherif", "أحمد شريف", "Chief Executive Officer", "الرئيس التنفيذي"],
    ["Rania Adel", "رانيا عادل", "Marketing Director", "مديرة التسويق"],
    ["Khaled Samir", "خالد سمير", "Founder", "المؤسس"],
    ["Laila Hassan", "ليلى حسن", "Commercial Director", "المديرة التجارية"],
    ["Mostafa Zaki", "مصطفى زكي", "Operations Manager", "مدير العمليات"],
    ["Yasmin Farid", "ياسمين فريد", "Head of Product", "مديرة المنتج"],
    ["Tarek Nabil", "طارق نبيل", "IT Manager", "مدير تقنية المعلومات"],
    ["Sara Gamal", "سارة جمال", "Finance Lead", "مديرة المالية"],
    ["Mohamed Ezz", "محمد عز", "Procurement Head", "مدير المشتريات"],
    ["Farida Selim", "فريدة سليم", "Brand Manager", "مديرة العلامة"],
    ["Ali Mansour", "علي منصور", "Sales Director", "مدير المبيعات"],
    ["Nada Ramadan", "ندى رمضان", "Customer Experience Lead", "مديرة تجربة العملاء"],
    ["Hesham Adel", "هشام عادل", "Plant Manager", "مدير المصنع"],
    ["Reem Hany", "ريم هاني", "HR Director", "مديرة الموارد البشرية"],
    ["Sherif Wagih", "شريف وجيه", "Co-founder", "شريك مؤسس"],
    ["Amira Nabil", "أميرة نبيل", "Regional Manager", "المديرة الإقليمية"],
    ["Omar Fawzy", "عمر فوزي", "Head of Retail", "مدير التجزئة"],
    ["Menna Tarek", "منة طارق", "Digital Lead", "مديرة الديجيتال"],
    ["Ziad Hossam", "زياد حسام", "Business Analyst", "محلل أعمال"],
    ["Salma Youssef", "سلمى يوسف", "Partnerships Manager", "مديرة الشراكات"],
    ["Bassem Raouf", "باسم رؤوف", "Chief Operating Officer", "مدير التشغيل"],
    ["Hala Magdy", "هالة مجدي", "Marketing Manager", "مديرة التسويق"],
    ["Kareem Shawky", "كريم شوقي", "Head of Supply", "مدير التوريد"],
    ["Dalia Mounir", "داليا منير", "Legal Counsel", "المستشار القانوني"],
    ["Alyaa Saeed", "علياء سعيد", "Category Manager", "مديرة الفئات"],
    ["Hussein Adel", "حسين عادل", "Engineering Lead", "مدير الهندسة"],
    ["Mai Abdelrahman", "مي عبد الرحمن", "Customer Success Lead", "مديرة نجاح العملاء"],
    ["Ramy Sobhy", "رامي صبحي", "Store Manager", "مدير المتجر"],
    ["Aya Hany", "آية هاني", "Content Lead", "مديرة المحتوى"],
    ["Fady Naguib", "فادي نجيب", "Logistics Manager", "مدير اللوجيستيكس"],
    ["Nourhan Ali", "نورهان علي", "Account Manager", "مديرة حسابات"],
    ["Tamer Safwat", "تامر صفوت", "Head of Expansion", "مدير التوسع"],
    ["Yara Hesham", "يارا هشام", "Product Marketing", "تسويق المنتج"],
    ["Adham Kamal", "أدهم كمال", "Technical Director", "المدير التقني"],
    ["Shaimaa Adel", "شيماء عادل", "Operations Lead", "مديرة العمليات"],
    ["Wael Fathy", "وائل فتحي", "General Manager", "المدير العام"],
    ["Rana Ibrahim", "رنا إبراهيم", "Head of Design", "مديرة التصميم"],
    ["Yehia Samy", "يحيى سامي", "Business Development", "تطوير الأعمال"],
    ["Malak Sherif", "ملك شريف", "Retail Analyst", "محللة تجزئة"],
  ];
  const relCycle = [
    "customer", "prospect", "prospect", "customer", "customer", "prospect",
    "prospect", "customer", "prospect", "vendor", "customer", "prospect",
  ];
  people.forEach((p, i) => {
    const rel = pick(relCycle, i);
    const companyIdx = i % companies.length;
    ins("contacts", {
      id: id("con", i + 1),
      name: p[0],
      name_ar: p[1],
      title: p[2],
      title_ar: p[3],
      company_id: id("cmp", companyIdx + 1),
      email: `${p[0].toLowerCase().replace(/[^a-z]+/g, ".")}@example.com`,
      phone: `+20 1${(i % 3) + 1} ${String(100 + i * 13).slice(0, 3)} ${String(7000 + i * 219).slice(0, 4)}`,
      relationship: rel === "vendor" ? "partner" : rel,
      owner_id: pick(owners, i + 2),
      source: pick(["Inbound", "Referral", "Outbound", "Event", "Website"], i),
      tags: pick(["vip", "renewal", "", "expansion", ""], i),
      last_activity_at: iso(daysAgo(i % 21)),
      created_at: iso(daysAgo((i * 11) % 150)),
      updated_at: iso(daysAgo(i % 9)),
      is_demo: 1,
    });
  });

  // ── Leads ────────────────────────────────────────────────────────────────
  const leadNames = [
    ["Aya Sultan", "آية سلطان", "Sultan Interiors", "website", "new", 62],
    ["Bassel Hany", "باسل هاني", "Hany Dental Group", "referral", "contacted", 74],
    ["Cyrine Adel", "سيرين عادل", "Cyrine Beauty Lab", "instagram", "qualified", 88],
    ["Moataz Nasser", "معتز ناصر", "Nasser Motors", "outbound", "new", 41],
    ["Farah Yassin", "فرح ياسين", "Yassin Clinics", "website", "contacted", 69],
    ["Gamal Rizk", "جمال رزق", "Rizk Furniture", "event", "qualified", 81],
    ["Heba Fouad", "هبة فؤاد", "Fouad Pharmacies", "whatsapp", "unqualified", 22],
    ["Ibrahim Saad", "إبراهيم سعد", "Saad Logistics", "referral", "new", 55],
    ["Jana Wagih", "جنا وجيه", "Wagih Retail", "instagram", "contacted", 66],
    ["Kareem Elmasry", "كريم المصري", "Elmasry Foods", "outbound", "qualified", 92],
    ["Lamia Fahmy", "لمياء فهمي", "Fahmy Realty", "website", "new", 48],
    ["Marwan Sabry", "مروان صبري", "Sabry Fitness", "whatsapp", "contacted", 71],
  ];
  leadNames.forEach((l, i) => {
    ins("leads", {
      id: id("led", i + 1),
      name: l[0],
      company_name: l[2],
      email: `${l[0].toLowerCase().replace(/[^a-z]+/g, ".")}@example.com`,
      phone: `+20 1${(i % 3) + 2} ${String(200 + i * 11).slice(0, 3)} ${String(9000 + i * 173).slice(0, 4)}`,
      source: l[3],
      status: l[4],
      score: l[5],
      owner_id: pick(owners, i),
      notes: "",
      created_at: iso(daysAgo(28 - i * 2)),
      is_demo: 1,
    });
  });

  // ── Deals ────────────────────────────────────────────────────────────────
  const stageIds = ["new", "qualified", "proposal", "negotiation", "won", "lost"];
  const dealDefs: [string, string, number, number][] = [
    ["Website + CRM rollout", "cmp_d001", 380000, 0],
    ["Patient booking system", "cmp_d003", 240000, 1],
    ["Sales CRM for 20 seats", "cmp_d004", 465000, 2],
    ["E-commerce replatform", "cmp_d005", 310000, 3],
    ["Investor portal", "cmp_d006", 520000, 4],
    ["WhatsApp ordering suite", "cmp_d007", 195000, 2],
    ["Fleet tracking module", "cmp_d008", 610000, 3],
    ["Dealer management system", "cmp_d009", 285000, 1],
    ["Loyalty app phase 1", "cmp_d010", 430000, 4],
    ["Retail analytics add-on", "cmp_d001", 120000, 0],
    ["Multi-branch POS", "cmp_d002", 210000, 5],
    ["Website retainer", "cmp_d005", 96000, 4],
    ["Custom CRM build", "cmp_d006", 750000, 2],
    ["Support desk integration", "cmp_d003", 88000, 1],
    ["Mobile app v2", "cmp_d008", 340000, 0],
    ["B2B ordering portal", "cmp_d010", 275000, 3],
  ];
  dealDefs.forEach((d, i) => {
    ins("deals", {
      id: id("deal", i + 1),
      title: d[0],
      company_id: d[1],
      contact_id: id("con", (i * 3) % people.length + 1),
      stage_id: stageIds[d[3]],
      value: d[2],
      currency: "EGP",
      owner_id: pick(owners, i),
      expected_close: iso(daysAhead(d[3] >= 4 ? -((i % 5) * 6 + 3) : (i % 40) + 5)),
      position: i,
      created_at: iso(daysAgo(70 - i * 3)),
      updated_at: iso(daysAgo(i % 12)),
      won_at: d[3] === 4 ? iso(daysAgo(i % 20)) : null,
      is_demo: 1,
    });
  });

  // ── Conversations & messages ─────────────────────────────────────────────
  const convos: [string, string, string, number][] = [
    ["cmp_d001", "whatsapp", "Re: pricing for 20 seats", 2],
    ["cmp_d003", "instagram", "Booking flow questions", 1],
    ["cmp_d004", "facebook", "Demo follow-up", 0],
    ["cmp_d005", "whatsapp", "Delivery timeline", 3],
    ["cmp_d007", "email", "Invoice clarification", 0],
    ["cmp_d002", "instagram", "Brand refresh brief", 1],
    ["cmp_d008", "whatsapp", "Integration with ERP", 0],
    ["cmp_d010", "email", "Renewal terms", 0],
    ["cmp_d006", "facebook", "Partnership intro", 1],
    ["cmp_d009", "whatsapp", "Stock sync issue", 0],
  ];
  const threadBodies = [
    ["Hello! We're comparing three CRMs this month. What's included in the Growth plan?", "out", "Happy to help — Growth covers 20 seats, pipeline, invoices and the WhatsApp inbox."],
    ["Does that include onboarding and data migration?", "in", "Yes, migration of your existing spreadsheet is included in the first month."],
  ];
  convos.forEach((c, i) => {
    const cid = id("conv", i + 1);
    const started = daysAgo(i * 2 + 1);
    ins("conversations", {
      id: cid,
      contact_id: id("con", (i * 4) % people.length + 1),
      channel: c[1],
      subject: c[2],
      status: i % 4 === 0 ? "pending" : "open",
      unread: c[3],
      assignee_id: pick(owners, i),
      last_message_at: iso(daysAgo(i % 4)),
      last_message_preview: "",
      created_at: iso(started),
      is_demo: 1,
    });
    const msgs: [string, string][] = [
      [threadBodies[0][0], "in"],
      [threadBodies[0][2], "out"],
      [threadBodies[1][0], "in"],
      [threadBodies[1][2], "out"],
    ];
    msgs.slice(0, 2 + (i % 3)).forEach((m, j) => {
      ins("messages", {
        id: `${cid}_m${j + 1}`,
        conversation_id: cid,
        direction: m[1],
        author_name: m[1] === "out" ? "Salma Adel" : people[(i * 4) % people.length][0],
        body: m[0],
        sent_at: iso(new Date(started.getTime() + j * 5400000)),
        is_demo: 1,
      });
    });
    out.push({
      sql: "UPDATE conversations SET last_message_preview = (SELECT body FROM messages WHERE conversation_id = ? ORDER BY sent_at DESC LIMIT 1) WHERE id = ?",
      params: [cid, cid],
    });
  });

  // ── Tasks ────────────────────────────────────────────────────────────────
  const taskDefs: [string, number, string][] = [
    ["Call back about the 20-seat pricing", 0, "high"],
    ["Send the proposal PDF to Forma Studio", 1, "high"],
    ["Prepare onboarding checklist for Bloom Clinics", 2, "normal"],
    ["Follow up on the signed contract", -1, "high"],
    ["Confirm demo slot for Atlas Retail", 3, "normal"],
    ["Review renewal terms with Casa Living", 4, "normal"],
    ["Update deal value after discount", 0, "low"],
    ["Collect VAT details from Delta Logistics", 5, "normal"],
    ["Share case study with Peak Ventures", 6, "low"],
    ["Book training session for the support team", 7, "normal"],
    ["Check the ERP integration scope", 2, "high"],
    ["Send invoice reminder to Olive Foods", -2, "high"],
    ["Draft Q1 pipeline review", 8, "normal"],
    ["Confirm Arabic content review", 1, "low"],
  ];
  taskDefs.forEach((t, i) => {
    const due = daysAhead(t[1]);
    ins("tasks", {
      id: id("task", i + 1),
      title: t[0],
      notes: "",
      due_date: iso(due).slice(0, 10),
      priority: t[2],
      status: i % 6 === 5 ? "done" : "open",
      contact_id: id("con", (i * 2) % people.length + 1),
      deal_id: id("deal", (i % 16) + 1),
      assignee_id: pick(owners, i),
      created_by: ownerId,
      created_at: iso(daysAgo(10 - (i % 8))),
      completed_at: i % 6 === 5 ? iso(daysAgo(1)) : null,
      is_demo: 1,
    });
  });

  // ── Calendar events ──────────────────────────────────────────────────────
  const eventDefs: [string, string, number, number][] = [
    ["Discovery call — Atlas Retail", "call", 1, 11],
    ["Product demo — Bloom Clinics", "demo", 1, 14],
    ["Pipeline review", "meeting", 2, 10],
    ["Onboarding kickoff — Nile Commerce", "meeting", 3, 12],
    ["Quarterly business review — Peak Ventures", "meeting", 4, 15],
    ["Follow-up — Casa Living", "call", 5, 9],
    ["Team standup", "meeting", 0, 10],
    ["Contract signing — Delta Logistics", "meeting", 6, 13],
    ["Training — Client Success team", "meeting", 7, 11],
    ["Renewal call — Olive Foods", "call", -2, 16],
    ["Design review — Forma Studio", "meeting", 8, 14],
    ["Weekly forecast", "meeting", 9, 10],
  ];
  eventDefs.forEach((e, i) => {
    const start = at(daysAhead(e[2]), e[3]);
    ins("events", {
      id: id("evt", i + 1),
      title: e[0],
      type: e[1],
      start_at: iso(start),
      end_at: iso(new Date(start.getTime() + 45 * 60000)),
      location: pick(["Google Meet", "Zoom", "NEXORA office", "Client office", ""], i),
      contact_id: id("con", (i * 3) % people.length + 1),
      owner_id: pick(owners, i),
      notes: "",
      created_at: iso(daysAgo(6)),
      is_demo: 1,
    });
  });

  // ── Invoices ─────────────────────────────────────────────────────────────
  const invDefs: [string, number, string][] = [
    ["cmp_d001", 0, "paid"],
    ["cmp_d003", 6, "sent"],
    ["cmp_d004", 12, "paid"],
    ["cmp_d005", 20, "sent"],
    ["cmp_d007", 30, "draft"],
    ["cmp_d010", 45, "paid"],
  ];
  invDefs.forEach((inv, i) => {
    const iid = id("inv", i + 1);
    const issue = daysAgo(inv[1]);
    ins("invoices", {
      id: iid,
      number: `INV-2026-${String(1041 + i)}`,
      contact_id: id("con", (i * 5) % people.length + 1),
      deal_id: id("deal", (i * 2) % 16 + 1),
      issue_date: iso(issue).slice(0, 10),
      due_date: iso(daysAhead(14 - inv[1])).slice(0, 10),
      currency: "EGP",
      status: inv[2],
      tax_rate: 14,
      discount: i === 2 ? 5000 : 0,
      notes: "Payment by bank transfer to NEXORA. Thank you for your business.",
      created_at: iso(issue),
      updated_at: iso(issue),
      is_demo: 1,
    });
    const items: [string, string, number, number][] = [
      ["CRM implementation — discovery, setup & migration", "تنفيذ نظام CRM — التحليل والإعداد ونقل البيانات", 1, 145000],
      ["Team training (2 sessions)", "تدريب الفريق (جلستان)", 2, 12000],
      ["Annual support retainer", "عقد دعم سنوي", 1, 48000],
    ];
    items.slice(0, 2 + (i % 2)).forEach((it, j) => {
      ins("invoice_items", {
        id: `${iid}_i${j + 1}`,
        invoice_id: iid,
        description: it[0],
        description_ar: it[1],
        qty: it[2],
        unit_price: it[3],
        position: j,
      });
    });
  });

  // ── Activity feed ────────────────────────────────────────────────────────
  const acts: [string, string, string][] = [
    ["deal", "moved Website + CRM rollout to Proposal", "deal_d001"],
    ["contact", "created contact Rana Ibrahim", "con_d040"],
    ["invoice", "marked INV-2026-1041 as paid", "inv_d001"],
    ["task", "completed Follow up on the signed contract", "task_d004"],
    ["deal", "won Investor portal (EGP 520,000)", "deal_d005"],
    ["conversation", "replied to Nile Commerce on WhatsApp", "conv_d001"],
    ["lead", "qualified lead Cyrine Beauty Lab", "led_d003"],
    ["contact", "imported 12 contacts from spreadsheet", ""],
  ];
  acts.forEach((a, i) => {
    ins("activity", {
      id: `act_d${String(i + 1).padStart(3, "0")}`,
      actor_id: pick([ownerId, ...owners], i),
      kind: a[0],
      subject: a[1],
      entity_type: a[0],
      entity_id: a[2],
      created_at: iso(new Date(now.getTime() - (i + 1) * 5.5 * 3600000)),
    });
  });

  out.push({ sql: "INSERT OR REPLACE INTO settings (key, value) VALUES ('demo_seeded_at', ?)", params: [nowIso] });
  return out;
}

export function clearSeed(): Stmt[] {
  const stmts: Stmt[] = [
    { sql: "DELETE FROM invoice_items WHERE invoice_id IN (SELECT id FROM invoices WHERE is_demo = 1)" },
  ];
  stmts.push({ sql: "DELETE FROM teams WHERE id IN ('team_growth','team_enterprise','team_success')" });
  const tables = ["invoices", "messages", "conversations", "tasks", "events", "deals", "leads", "contacts", "companies", "orders"];
  for (const t of tables) stmts.push({ sql: `DELETE FROM ${t} WHERE is_demo = 1` });
  stmts.push({ sql: "DELETE FROM users WHERE is_demo = 1" });
  stmts.push({ sql: "DELETE FROM activity" });
  stmts.push({ sql: "DELETE FROM settings WHERE key = 'demo_seeded_at'" });
  return stmts;
}
