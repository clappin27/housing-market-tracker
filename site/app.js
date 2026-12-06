import { lineChart, monthLabel } from "./linechart.js";

const US_ID = "102001";
const CHART_KEYS = ["zhvi", "zori", "inventory", "days_pending"];
const COMPARE_SLOTS = [2, 3, 4];
const RANGES = [["5y", "5 yrs", 60], ["10y", "10 yrs", 120], ["all", "All", null]];

const app = document.getElementById("app");
const S = {
  meta: null,
  alerts: null,
  properties: { title: "Properties", list: [] },
  metros: [],
  byId: new Map(),
  datasets: {},
  series: new Map(),
  range: "10y",
  compare: [], // [{id, slot}]
  compareFor: null,
  token: 0,
  table: { sort: "rank", dir: 1, q: "", st: "", limit: 50 },
  local: null, // site/data/local.json: target towns and Boston neighborhoods
  localSeries: new Map(),
  towns: { sort: "zhvi_ch5", dir: -1, group: "", picked: null, metric: "zhvi" },
};

// ------------------------------------------------------------------ formatting

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usdShort = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumSignificantDigits: 3 });
const num = new Intl.NumberFormat("en-US");
const numShort = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });

/** style: "full" (tooltips, tables), "short" (tiles, axis ticks, end labels) */
function fmt(unit, v, style = "full") {
  if (v == null) return "—";
  if (unit === "usd") return style === "full" ? usd.format(v) : usdShort.format(v);
  if (unit === "usd_month") return style === "short" && v >= 10000 ? usdShort.format(v) : usd.format(v);
  if (unit === "count") return style === "short" && v >= 10000 ? numShort.format(v) : num.format(v);
  if (unit === "days") return style === "full" ? `${num.format(v)} days` : num.format(v);
  return num.format(v);
}
const signed = (p) => `${p > 0 ? "+" : p < 0 ? "−" : ""}${Math.abs(p).toFixed(1)}%`;
const mIdx = (s) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7)) - 1;
const safeUrl = (u) => (typeof u === "string" && /^https:\/\//.test(u) ? u : null);

// ------------------------------------------------------------------ DOM helpers

function h(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") node.className = v;
    else if (k === "text") node.textContent = v;
    else if (k === "style") Object.assign(node.style, v);
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) node.append(kid instanceof Node ? kid : String(kid));
  return node;
}

function icon(kind, size = 18) {
  const paths = {
    house: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
    search: "M10.5 4a6.5 6.5 0 1 0 4.03 11.6l4.43 4.43 1.06-1.06-4.43-4.43A6.5 6.5 0 0 0 10.5 4zm0 1.5a5 5 0 1 1 0 10 5 5 0 0 1 0-10z",
    download: "M12 3v11m0 0-4.5-4.5M12 14l4.5-4.5M4 17v3h16v-3",
  };
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("width", size);
  s.setAttribute("height", size);
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("aria-hidden", "true");
  const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
  p.setAttribute("d", paths[kind]);
  if (kind === "search") p.setAttribute("fill", "currentColor");
  else {
    p.setAttribute("fill", "none");
    p.setAttribute("stroke", "currentColor");
    p.setAttribute("stroke-width", "1.7");
    p.setAttribute("stroke-linejoin", "round");
    p.setAttribute("stroke-linecap", "round");
  }
  s.appendChild(p);
  return s;
}

// Replace the page content, skipping sections that have nothing to show (null).
const mount = (...kids) => app.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));

async function getJSON(path) {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path} returned ${r.status}`);
  return r.json();
}

function loadSeries(id) {
  if (!S.series.has(id)) {
    const p = getJSON(`data/series/${id}.json`).catch((e) => {
      S.series.delete(id);
      throw e;
    });
    S.series.set(id, p);
  }
  return S.series.get(id);
}

function loadLocalSeries(id) {
  if (!S.localSeries.has(id)) {
    const p = getJSON(`data/local/${id}.json`).catch((e) => {
      S.localSeries.delete(id);
      throw e;
    });
    S.localSeries.set(id, p);
  }
  return S.localSeries.get(id);
}

// ------------------------------------------------------------------ search combobox

let comboCount = 0;
function combobox(root, { placeholder, label, onPick, exclude = () => false }) {
  const listId = `combo-list-${++comboCount}`;
  const input = h("input", {
    type: "search", placeholder, "aria-label": label, autocomplete: "off", spellcheck: "false",
    role: "combobox", "aria-expanded": "false", "aria-autocomplete": "list", "aria-controls": listId,
  });
  const list = h("ul", { role: "listbox", id: listId, hidden: true });
  const ic = icon("search", 16);
  ic.classList.add("combo-icon");
  root.append(ic, input, list);

  let items = [];
  let active = -1;
  const close = () => {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  };
  const paint = () => {
    if (!input.value.trim()) return close();
    list.replaceChildren(
      ...(items.length
        ? items.map((m, i) =>
            h("li", {
              role: "option", id: `${listId}-${i}`, "aria-selected": i === active ? "true" : "false",
              onmousedown: (e) => { e.preventDefault(); pick(m); },
            },
            h("span", { text: m.name }),
            h("span", { class: "combo-meta", text: m.latest.zhvi ? usdShort.format(m.latest.zhvi[0]) : "" })))
        : [h("li", { class: "combo-empty", text: "No matching metro areas" })]),
    );
    list.hidden = false;
    input.setAttribute("aria-expanded", "true");
    if (active >= 0) input.setAttribute("aria-activedescendant", `${listId}-${active}`);
    else input.removeAttribute("aria-activedescendant");
  };
  const search = () => {
    const q = input.value.trim().toLowerCase();
    const toks = q.split(/[\s,]+/).filter(Boolean);
    items = toks.length
      ? S.metros
          .filter((m) => !exclude(m) && toks.every((t) => m.name.toLowerCase().includes(t)))
          .sort((a, b) => (b.name.toLowerCase().startsWith(q) - a.name.toLowerCase().startsWith(q)) || a.rank - b.rank)
          .slice(0, 8)
      : [];
    active = items.length ? 0 : -1;
    paint();
  };
  const pick = (m) => {
    input.value = "";
    close();
    onPick(m);
  };
  input.addEventListener("input", search);
  input.addEventListener("focus", () => input.value.trim() && search());
  input.addEventListener("blur", () => setTimeout(close, 100));
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!items.length) return;
      active = (active + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      paint();
    } else if (e.key === "Enter") {
      if (items[active]) pick(items[active]);
    } else if (e.key === "Escape") {
      input.value = "";
      close();
    } else return;
    e.preventDefault();
  });
  return input;
}

// ------------------------------------------------------------------ shared pieces

function tile(metro, key) {
  if (key === "yield") {
    if (metro.yield == null) return null;
    return h("div", { class: "tile" },
      h("div", { class: "tile-label", text: "Gross rent yield" }),
      h("div", { class: "tile-value", text: `${metro.yield.toFixed(1)}%` }),
      h("div", { class: "tile-delta", text: "Yearly rent ÷ home value" }));
  }
  const ds = S.datasets[key];
  const L = metro.latest[key];
  if (!ds || !L) return null;
  const [v, ch] = L;
  const value = h("div", { class: "tile-value" }, fmt(ds.unit, v, "short"));
  if (ds.unit === "usd_month") value.append(h("small", { text: " /mo" }));
  if (ds.unit === "days") value.append(h("small", { text: " days" }));
  const label = ds.latest_month !== S.meta.latest_month ? `${ds.label} (${monthLabel(mIdx(ds.latest_month))})` : ds.label;
  return h("div", { class: "tile", title: ds.note },
    h("div", { class: "tile-label", text: label }),
    value,
    h("div", { class: "tile-delta" },
      ch == null ? "No year-ago figure" : [h("strong", { text: `${ch > 0 ? "▲" : ch < 0 ? "▼" : ""} ${signed(ch)}` }), " vs a year ago"]));
}

function tiles(metro, keys) {
  return h("div", { class: "tiles" }, keys.map((k) => tile(metro, k)));
}

function photoTitle(photo) {
  try {
    return decodeURIComponent(photo.wiki_page.split("/wiki/")[1]).replace(/_/g, " ");
  } catch {
    return "";
  }
}

function credit(photo, cls, long) {
  const file = safeUrl(photo.file_page);
  const lic = safeUrl(photo.license_url);
  const ext = { target: "_blank", rel: "noopener" };
  return h("p", { class: cls, title: `Photo: ${photo.credit}, ${photo.license}` },
    "Photo: ",
    file ? h("a", { href: file, ...ext, text: photo.credit }) : photo.credit,
    " · ",
    lic ? h("a", { href: lic, ...ext, text: photo.license }) : photo.license,
    long ? ", via Wikimedia Commons" : null);
}

function fallbackArt(size) {
  return h("div", { class: "photo-fallback" }, icon("house", size));
}

// ------------------------------------------------------------------ property cards

// Homes listed in site/properties.json. The site never copies Zillow's numbers or
// photos: each card links to the home on Zillow, where the Zestimate is shown.

const isZillowUrl = (u) => typeof u === "string" && /^https:\/\/(www\.)?zillow\.com\//.test(u);

function zillowLink(p) {
  if (isZillowUrl(p.zillow_url)) return p.zillow_url;
  // Zillow's address search opens the home's page when it recognizes the address.
  const slug = encodeURIComponent(p.address.replace(/\s+/g, "-")).replace(/%2C/gi, ",");
  return `https://www.zillow.com/homes/${slug}_rb/`;
}

// Only your own photos, saved in site/photos/.
const ownPhoto = (path) =>
  typeof path === "string" && /^photos\/[\w\-. ]+\.(jpe?g|png|webp|avif|gif)$/i.test(path) ? encodeURI(path) : null;

function propertyMetro(p) {
  if (typeof p.metro === "string" && p.metro.trim()) {
    const want = p.metro.trim().toLowerCase();
    return S.metros.find((m) => m.name.toLowerCase() === want) || null;
  }
  // "12 Elm St, Boston, MA 02118" -> the metro named "Boston, MA"
  const parts = p.address.split(",").map((x) => x.trim());
  if (parts.length < 3) return null;
  const city = parts[parts.length - 2].toLowerCase();
  const state = (parts[parts.length - 1].match(/^[A-Za-z]{2}\b/) || [""])[0].toUpperCase();
  return S.metros.find((m) => m.type === "metro" && m.state === state && m.name.split(",")[0].trim().toLowerCase() === city) || null;
}

function loadProperties(doc) {
  const list = Array.isArray(doc?.properties) ? doc.properties : [];
  return {
    title: typeof doc?.title === "string" && doc.title.trim() ? doc.title.trim() : "Properties",
    list: list
      .filter((p) => p && typeof p.address === "string" && p.address.trim())
      .map((p) => ({ ...p, address: p.address.trim().replace(/\s+/g, " ") }))
      .map((p) => ({ ...p, metroRef: propertyMetro(p) })),
  };
}

function propertyCard(p, { showArea }) {
  const photo = ownPhoto(p.photo);
  const comma = p.address.indexOf(",");
  const street = comma > 0 ? p.address.slice(0, comma) : p.address;
  const locality = comma > 0 ? p.address.slice(comma + 1).trim() : "";
  const pos = (v) => (typeof v === "number" && isFinite(v) && v > 0 ? v : null);
  const facts = [
    pos(p.beds) && `${p.beds} bd`,
    pos(p.baths) && `${p.baths} ba`,
    pos(p.sqft) && `${num.format(p.sqft)} sq ft`,
  ].filter(Boolean).join(" · ");
  const m = p.metroRef;
  const zv = m?.latest?.zhvi;
  return h("article", { class: "card prop-card" },
    h("div", { class: "card-photo" },
      photo ? h("img", { src: photo, alt: typeof p.photo_alt === "string" ? p.photo_alt : `Photo of ${street}`, loading: "lazy", decoding: "async" }) : fallbackArt(36),
      p.label ? h("span", { class: "prop-label", text: String(p.label) }) : null),
    h("div", { class: "card-body" },
      h("h3", { class: "card-name", text: street }),
      locality ? h("span", { class: "card-stats", text: locality }) : null,
      facts ? h("span", { class: "prop-facts", text: facts }) : null,
      p.note ? h("p", { class: "prop-note", text: String(p.note) }) : null,
      showArea && m && zv
        ? h("a", { class: "prop-area", href: `#/metro/${m.id}` },
            `${m.name} area: typical home ${fmt("usd", zv[0], "short")}${zv[1] != null ? `, ${signed(zv[1])} in a year` : ""}`)
        : null,
      h("div", { class: "prop-actions" },
        h("a", {
          class: "btn", href: zillowLink(p), target: "_blank", rel: "noopener",
          "aria-label": `See the Zestimate for ${p.address} on Zillow (opens in a new tab)`,
        }, "See Zestimate on Zillow ↗"))),
    photo && p.photo_credit ? h("p", { class: "photo-credit", text: `Photo: ${p.photo_credit}` }) : null);
}

function propertiesSection(list, title, showArea) {
  if (!list.length) return null;
  return h("section", { "aria-labelledby": "props-h" },
    h("div", { class: "section-head" },
      h("h2", { id: "props-h", text: title }),
      h("p", { text: "Zestimate® home values are Zillow's. Each link opens the home on Zillow." })),
    h("div", { class: "card-grid" }, list.map((p) => propertyCard(p, { showArea }))));
}

// ------------------------------------------------------------------ home view

const ALERT_TAGS = {
  streak: "Losing streak", turn: "Turning point", big: "Big move",
  extreme: "Multi-year high/low", record: "Record", mover: "Top mover",
};
const ALERTS_SHOWN = 6;

function alertRow(a) {
  const isUS = a.id === US_ID;
  const href = a.area === "local" ? `#/towns/${a.id}` : `#/metro/${a.id}`;
  return h("li", { class: "alert" },
    h("span", { class: "alert-dir", text: a.dir === "up" ? "▲" : "▼", "aria-label": a.dir === "up" ? "Up" : "Down" }),
    h("div", { class: "alert-body" },
      h("a", { class: "alert-area", href, text: isUS ? "United States" : a.name }),
      h("p", { class: "alert-text", text: a.text })),
    h("span", { class: "alert-tag", text: ALERT_TAGS[a.kind] || "" }));
}

function alertsSection() {
  const A = S.alerts;
  if (!A || !Array.isArray(A.alerts)) return null;
  const month = monthLabel(mIdx(A.month));
  const followed = Math.max(0, (A.watching || 1) - 1);
  const head = h("div", { class: "section-head" },
    h("h2", { id: "alerts-h", text: "Market alerts" }),
    h("p", { text: `What stood out in the ${month} data for the U.S., ${followed} watched metro areas, and the biggest movers among the ${A.mover_pool} largest.` }));
  if (!A.alerts.length) {
    return h("section", { "aria-labelledby": "alerts-h" }, head,
      h("p", { class: "alerts-empty", text: `Nothing unusual in the ${month} data for the watched areas.` }));
  }
  return h("section", { "aria-labelledby": "alerts-h" }, head, alertList(A.alerts));
}

function alertList(alerts, shown = ALERTS_SHOWN) {
  const list = h("ul", { class: "alert-list" });
  let open = false;
  const toggle = h("button", {
    class: "btn", type: "button", "aria-expanded": "false",
    onclick: () => { open = !open; toggle.setAttribute("aria-expanded", String(open)); paint(); },
  });
  const paint = () => {
    list.replaceChildren(...(open ? alerts : alerts.slice(0, shown)).map(alertRow));
    toggle.textContent = open ? "Show fewer" : `Show all ${alerts.length} alerts`;
  };
  paint();
  return [list, alerts.length > shown ? h("div", { class: "more" }, toggle) : null];
}

// Home-page teaser for the target towns page.
function localTeaser() {
  const L = S.local;
  if (!L || !L.areas?.length) return null;
  const A = S.alerts?.local_alerts;
  const month = monthLabel(mIdx(L.month));
  const ranked = L.areas.filter((a) => a.zhvi?.ch5 != null).sort((a, b) => b.zhvi.ch5 - a.zhvi.ch5);
  const top = ranked[0];
  const bottom = ranked[ranked.length - 1];
  return h("section", { "aria-labelledby": "towns-teaser-h" },
    h("div", { class: "section-head" },
      h("h2", { id: "towns-teaser-h", text: "Your target towns" }),
      h("p", {}, h("a", { href: "#/towns", text: `Compare all ${L.areas.length} towns and neighborhoods →` }))),
    top && bottom && top !== bottom
      ? h("p", { class: "lede", style: { marginBottom: "14px" } },
          `${month}: over five years, typical home values rose most in ${top.label} (${signed(top.zhvi.ch5)}) and least in ${bottom.label} (${signed(bottom.zhvi.ch5)}).`)
      : null,
    A?.length ? alertList(A, 4) : h("p", { class: "alerts-empty", text: `Nothing unusual in the ${month} data for your target towns.` }));
}

function card(m) {
  const L = m.latest;
  const p = m.photo && safeUrl(m.photo.card) ? m.photo : null;
  const stats = [
    L.zhvi && L.zhvi[1] != null ? `${signed(L.zhvi[1])} in a year` : null,
    L.zori ? `rent ${usd.format(L.zori[0])}/mo` : null,
  ].filter(Boolean).join(" · ");
  return h("article", { class: "card" },
    h("a", { class: "card-link", href: `#/metro/${m.id}` },
      h("div", { class: "card-photo" },
        p ? h("img", { src: p.card, alt: `View of ${photoTitle(p) || m.name}`, loading: "lazy", decoding: "async" }) : fallbackArt(36)),
      h("div", { class: "card-body" },
        h("span", { class: "card-name", text: m.name }),
        h("span", { class: "card-value", text: L.zhvi ? usd.format(L.zhvi[0]) : "—" }),
        h("span", { class: "card-stats", text: stats || " " }))),
    p ? credit(p, "photo-credit", false) : null);
}

const COLS = [
  { key: "rank", label: "#", get: (m) => m.rank, cell: (v) => String(v) },
  { key: "name", label: "Metro area", get: (m) => m.name },
  { key: "zhvi", label: "Home value", get: (m) => m.latest.zhvi?.[0], cell: (v) => usd.format(v) },
  { key: "zhvi_ch", label: "1-yr", get: (m) => m.latest.zhvi?.[1], cell: signed },
  { key: "zori", label: "Rent /mo", get: (m) => m.latest.zori?.[0], cell: (v) => usd.format(v) },
  { key: "zori_ch", label: "1-yr", get: (m) => m.latest.zori?.[1], cell: signed },
  { key: "yield", label: "Gross yield", get: (m) => m.yield, cell: (v) => `${v.toFixed(1)}%` },
  { key: "inventory", label: "For sale", get: (m) => m.latest.inventory?.[0], cell: (v) => num.format(v) },
  { key: "days_pending", label: "Days to pending", get: (m) => m.latest.days_pending?.[0], cell: (v) => num.format(v) },
];

function rankingSection() {
  const T = S.table;
  const states = [...new Set(S.metros.filter((m) => m.state).map((m) => m.state))].sort();
  const body = h("tbody");
  const count = h("span", { class: "table-count" });
  const more = h("div", { class: "more" });
  const headRow = h("tr");
  const thead = h("thead", {}, headRow);

  const paintHead = () => {
    headRow.replaceChildren(...COLS.map((c) => {
      const activeSort = T.sort === c.key;
      return h("th", { scope: "col", "aria-sort": activeSort ? (T.dir > 0 ? "ascending" : "descending") : "none" },
        h("button", {
          class: "sort-btn", type: "button", "aria-sort-active": activeSort ? "true" : "false",
          onclick: () => {
            if (T.sort === c.key) T.dir = -T.dir;
            else { T.sort = c.key; T.dir = c.key === "name" || c.key === "rank" ? 1 : -1; }
            paintHead();
            paintBody();
          },
        }, c.label, activeSort ? (T.dir > 0 ? " ↑" : " ↓") : ""));
    }));
  };

  const paintBody = () => {
    const q = T.q.trim().toLowerCase();
    const col = COLS.find((c) => c.key === T.sort);
    const rows = S.metros
      .filter((m) => m.type === "metro" && (!T.st || m.state === T.st) && (!q || m.name.toLowerCase().includes(q)))
      .sort((a, b) => {
        const va = col.get(a);
        const vb = col.get(b);
        if (va == null && vb == null) return a.rank - b.rank;
        if (va == null) return 1;
        if (vb == null) return -1;
        return (typeof va === "string" ? va.localeCompare(vb) : va - vb) * T.dir || a.rank - b.rank;
      });
    const shown = rows.slice(0, T.limit);
    body.replaceChildren(...shown.map((m) => {
      const href = `#/metro/${m.id}`;
      return h("tr", { onclick: (e) => { if (!e.target.closest("a")) location.hash = href; } },
        COLS.map((c) => {
          if (c.key === "name") return h("td", {}, h("a", { href, text: m.name }));
          const v = c.get(m);
          return v == null ? h("td", { class: "dim", text: "—" }) : h("td", { class: c.key === "rank" ? "dim" : null, text: c.cell(v) });
        }));
    }));
    count.textContent = rows.length ? `Showing ${num.format(shown.length)} of ${num.format(rows.length)}` : "No metro areas match.";
    more.replaceChildren(rows.length > shown.length
      ? h("button", { class: "btn", type: "button", onclick: () => { T.limit += 100; paintBody(); } }, `Show ${Math.min(100, rows.length - shown.length)} more`)
      : "");
  };

  const filter = h("input", {
    type: "search", placeholder: "Filter by name", "aria-label": "Filter metro areas by name", value: T.q,
    oninput: (e) => { T.q = e.target.value; T.limit = 50; paintBody(); },
  });
  const stateSel = h("select", {
    "aria-label": "Filter by state",
    onchange: (e) => { T.st = e.target.value; T.limit = 50; paintBody(); },
  }, h("option", { value: "", text: "All states" }), states.map((s) => h("option", { value: s, text: s, selected: s === T.st })));

  paintHead();
  paintBody();
  return h("section", {},
    h("div", { class: "section-head" },
      h("h2", { text: "All metro areas" }),
      h("p", { text: `Latest month: ${monthLabel(mIdx(S.meta.latest_month))}. Select a row for charts.` })),
    h("div", { class: "controls" },
      filter, stateSel, count, h("span", { class: "spacer" }),
      h("a", { class: "btn", href: "data/latest.csv", download: "housing-market-latest.csv" }, icon("download", 16), "Download CSV")),
    h("div", { class: "table-wrap" }, h("table", { class: "rank-table" }, thead, body)),
    more);
}

function renderHome() {
  document.title = S.meta.site_title;
  const us = S.byId.get(US_ID);
  const latest = monthLabel(mIdx(S.meta.latest_month));
  mount(
    h("section", {},
      h("h1", { text: "U.S. housing market" }),
      h("p", {
        class: "lede",
        text: `Typical home values, rents and listings for ${num.format(S.meta.metro_count)} metro areas, from Zillow Research. Data through ${latest}. The site checks for new numbers every day.`,
      }),
      us ? tiles(us, ["zhvi", "zori", "yield", "inventory", "days_pending"]) : null,
      us ? h("p", { style: { marginTop: "12px" } }, h("a", { href: `#/metro/${US_ID}`, text: "National trends →" })) : null),
    alertsSection(),
    localTeaser(),
    propertiesSection(S.properties.list, S.properties.title, true),
    h("section", {},
      h("div", { class: "section-head" }, h("h2", { text: "Featured metro areas" })),
      h("div", { class: "card-grid" }, S.meta.featured.map((id) => S.byId.get(id)).filter(Boolean).map(card))),
    rankingSection(),
  );
}

// ------------------------------------------------------------------ metro view

function sliceSeries(s, x0, x1) {
  const start = mIdx(s.start);
  const out = new Array(x1 - x0 + 1);
  for (let i = x0; i <= x1; i++) {
    const v = s.values[i - start];
    out[i - x0] = v === undefined ? null : v;
  }
  return out;
}

function chartCard(key, entities) {
  const ds = S.datasets[key];
  const last = mIdx(ds.latest_month);
  const main = entities[0];
  let shown = entities.filter((e) => e.s && e.s[key]);
  const notes = [];
  if (key === "inventory" && main.id !== US_ID && shown.some((e) => e.id === US_ID)) {
    shown = shown.filter((e) => e.id !== US_ID);
    notes.push("United States isn't shown here: its national total would flatten every metro line.");
  }
  const missing = entities.filter((e) => !(e.s && e.s[key])).map((e) => e.name);
  if (missing.length) notes.push(`Zillow has no ${ds.label.toLowerCase()} figures for ${missing.join(", ")}.`);

  const months = RANGES.find((r) => r[0] === S.range)[2];
  const x1 = last;
  const x0 = months ? last - months + 1 : Math.min(...shown.map((e) => mIdx(e.s[key].start)));
  const series = shown.map((e) => ({ id: e.id, name: e.name, slot: e.slot, points: sliceSeries(e.s[key], x0, x1) }));

  const mainNow = main.s && main.s[key] ? sliceSeries(main.s[key], x1, x1)[0] : null;
  const chartHost = h("div", { class: "chart" });
  const tableHost = h("div", { class: "table-wrap", hidden: true });
  const toggle = h("button", {
    class: "ghost", type: "button", "aria-expanded": "false",
    onclick: () => {
      const open = tableHost.hidden;
      tableHost.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      toggle.textContent = open ? "Hide table" : "Table";
      if (open && !tableHost.firstChild) tableHost.append(seriesTable(series, x0, x1, ds.unit));
    },
  }, "Table");

  const cardEl = h("article", { class: "chart-card" },
    h("header", {},
      h("div", {},
        h("h3", { text: ds.label }),
        h("p", { class: "chart-sub" },
          `${main.name}, ${monthLabel(x1)}: `,
          h("span", { class: "now", text: fmt(ds.unit, mainNow) }))),
      toggle),
    series.length > 1
      ? h("div", { class: "legend" }, series.map((s) => h("span", {}, h("i", { class: "key", style: { background: `var(--s${s.slot})` } }), s.name)))
      : null,
    chartHost,
    tableHost,
    notes.map((n) => h("p", { class: "chart-note", text: n })));

  requestAnimationFrame(() =>
    lineChart(chartHost, {
      series, x0, x1,
      label: `${ds.label}, ${monthLabel(x0)} to ${monthLabel(x1)}: ${series.map((s) => s.name).join(", ")}`,
      formatTick: (v, top) => fmt(ds.unit, v, ds.unit === "usd" || top >= 10000 ? "short" : "full").replace(" days", ""),
      formatValue: (v) => fmt(ds.unit, v, "full"),
    }));
  return cardEl;
}

function seriesTable(series, x0, x1, unit) {
  const rows = [];
  for (let i = x1; i >= x0; i--) {
    if (series.every((s) => s.points[i - x0] == null)) continue;
    rows.push(h("tr", {}, h("td", { text: monthLabel(i) }), series.map((s) => h("td", { text: fmt(unit, s.points[i - x0]) }))));
  }
  return h("table", {},
    h("thead", {}, h("tr", {}, h("th", { scope: "col", text: "Month" }), series.map((s) => h("th", { scope: "col", text: s.name })))),
    h("tbody", {}, rows));
}

async function drawCharts(metro, grid, token) {
  grid.classList.add("refreshing");
  const ids = [metro.id, ...S.compare.map((c) => c.id)];
  let data;
  try {
    data = await Promise.all(ids.map(loadSeries));
  } catch (e) {
    if (token === S.token) grid.replaceChildren(h("p", { class: "error", text: `Chart data didn't load (${e.message}).` }));
    return;
  }
  if (token !== S.token) return;
  const entities = ids.map((id, i) => ({
    id, name: S.byId.get(id).name, slot: i === 0 ? 1 : S.compare[i - 1].slot, s: data[i],
  }));
  grid.replaceChildren(...CHART_KEYS.map((k) => chartCard(k, entities)));
  grid.classList.remove("refreshing");
}

function renderMetro(metro) {
  const token = ++S.token;
  document.title = `${metro.name} · ${S.meta.site_title}`;
  const isUS = metro.type === "country";
  if (S.compareFor !== metro.id) {
    S.compare = isUS ? [] : [{ id: US_ID, slot: 2 }];
    S.compareFor = metro.id;
  }
  const p = metro.photo && safeUrl(metro.photo.src) ? metro.photo : null;
  const ds0 = S.datasets.zhvi;
  const sub = isUS
    ? `National figures · data through ${monthLabel(mIdx(ds0.latest_month))}`
    : `Metro area · #${metro.rank} by population · data through ${monthLabel(mIdx(ds0.latest_month))}`;

  const grid = h("div", { class: "chart-grid" }, h("p", { class: "loading", text: "Loading charts…" }));
  const redraw = () => drawCharts(metro, grid, S.token);

  const rangeSeg = h("div", { class: "seg", role: "group", "aria-label": "Time range" },
    RANGES.map(([key, label]) =>
      h("button", {
        type: "button", "aria-pressed": S.range === key ? "true" : "false",
        onclick: (e) => {
          S.range = key;
          rangeSeg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === e.currentTarget)));
          redraw();
        },
      }, label)));

  const compareBox = h("div", { class: "compare" });
  const paintCompare = () => {
    const chips = S.compare.map((c) => {
      const m = S.byId.get(c.id);
      return h("span", { class: "chip" },
        h("i", { class: "key", style: { background: `var(--s${c.slot})` } }),
        m.name,
        h("button", {
          type: "button", "aria-label": `Remove ${m.name} from comparison`,
          onclick: () => { S.compare = S.compare.filter((x) => x.id !== c.id); paintCompare(); redraw(); },
        }, "×"));
    });
    compareBox.replaceChildren(h("span", { class: "filter-label", text: "Compare with" }), ...chips);
    if (S.compare.length < COMPARE_SLOTS.length) {
      const box = h("div", { class: "combo" });
      compareBox.append(box);
      combobox(box, {
        placeholder: S.compare.length ? "Add another" : "Add a metro area",
        label: "Add a metro area to compare",
        exclude: (m) => m.id === metro.id || S.compare.some((c) => c.id === m.id),
        onPick: (m) => {
          const used = new Set(S.compare.map((c) => c.slot));
          S.compare.push({ id: m.id, slot: COMPARE_SLOTS.find((s) => !used.has(s)) });
          paintCompare();
          redraw();
          compareBox.querySelector("input")?.focus();
        },
      });
    }
  };
  paintCompare();

  const notes = h("dl", { class: "notes" },
    CHART_KEYS.concat(["list_price", "sale_price"]).map((k) => S.datasets[k]).filter(Boolean)
      .map((d) => [h("dt", { text: d.label }), h("dd", { text: d.note })]),
    h("dt", { text: "Gross rent yield" }),
    h("dd", { text: "Typical yearly rent divided by typical home value. A quick screen only: it ignores vacancy, taxes, insurance and upkeep, and Zillow's rent and value indexes cover slightly different sets of homes." }));

  mount(
    h("a", { class: "back", href: "#/" }, "← All metro areas"),
    h("section", { class: p ? "metro-head" : "metro-head no-photo" },
      h("div", {},
        h("h1", { text: metro.name }),
        h("p", { class: "metro-sub", text: sub }),
        tiles(metro, ["zhvi", "zori", "yield", "list_price", "sale_price", "inventory", "days_pending"])),
      p
        ? h("figure", { class: "metro-photo" },
            h("div", { class: "frame" }, h("img", { src: p.src, alt: `View of ${photoTitle(p) || metro.name}`, decoding: "async" })),
            h("figcaption", {}, credit(p, "", true)))
        : null),
    h("div", { class: "filter-row" }, h("div", {}, h("span", { class: "filter-label", text: "Range" }), rangeSeg), compareBox),
    grid,
    propertiesSection(S.properties.list.filter((x) => x.metroRef?.id === metro.id), `${S.properties.title} in this area`, false),
    notes,
  );
  drawCharts(metro, grid, token);
}

// ------------------------------------------------------------------ target towns view

const GROUP_LABEL = { town: "Town or city", neighborhood: "Neighborhood" };
const TOWN_COLS = [
  { key: "label", label: "Area", get: (a) => a.label || a.name },
  { key: "group", label: "Type", get: (a) => GROUP_LABEL[a.group] || "Reference" },
  { key: "zhvi", label: "Home value", get: (a) => a.zhvi?.value, cell: (v) => usd.format(v) },
  { key: "zhvi_ch1", label: "1-yr", get: (a) => a.zhvi?.ch1, cell: signed, bar: true },
  { key: "zhvi_ch5", label: "5-yr", get: (a) => a.zhvi?.ch5, cell: signed, bar: true },
  { key: "zori", label: "Rent /mo", get: (a) => a.zori?.value, cell: (v) => usd.format(v) },
  { key: "zori_ch1", label: "Rent 1-yr", get: (a) => a.zori?.ch1, cell: signed },
  { key: "zori_ch5", label: "Rent 5-yr", get: (a) => a.zori?.ch5, cell: signed },
  { key: "yield", label: "Gross yield", get: (a) => a.yield, cell: (v) => `${v.toFixed(1)}%` },
];
const TOWN_PICK_MAX = 4;

// A small bar under a percent change, scaled to the largest change in its column.
function changeCell(v, max, text) {
  const w = max ? Math.min(100, (Math.abs(v) / max) * 100) : 0;
  return h("td", { class: "chg" },
    h("span", { text }),
    h("span", { class: `chg-bar ${v < 0 ? "neg" : "pos"}`, "aria-hidden": "true" }, h("i", { style: { width: `${w}%` } })));
}

function townsTable(onPickChange) {
  const L = S.local;
  const T = S.towns;
  const headRow = h("tr");
  const body = h("tbody");
  const refBody = h("tbody", { class: "ref-rows" });
  const maxOf = (key) => Math.max(0, ...L.areas.map((a) => Math.abs(TOWN_COLS.find((c) => c.key === key).get(a) ?? 0)));

  const paintHead = () => {
    headRow.replaceChildren(h("th", { scope: "col", class: "pick-col" }, h("span", { class: "sr-only", text: "On chart" })),
      ...TOWN_COLS.map((c) => {
        const activeSort = T.sort === c.key;
        return h("th", { scope: "col", "aria-sort": activeSort ? (T.dir > 0 ? "ascending" : "descending") : "none" },
          h("button", {
            class: "sort-btn", type: "button",
            onclick: () => {
              if (T.sort === c.key) T.dir = -T.dir;
              else { T.sort = c.key; T.dir = c.key === "label" || c.key === "group" ? 1 : -1; }
              paintHead();
              paintBody();
            },
          }, c.label, activeSort ? (T.dir > 0 ? " ↑" : " ↓") : ""));
      }));
  };

  const row = (a, ref) => {
    const picked = T.picked.includes(a.id);
    const box = ref ? null : h("input", {
      type: "checkbox", checked: picked, "aria-label": `Show ${a.label} on the chart`,
      disabled: !picked && T.picked.length >= TOWN_PICK_MAX,
      onchange: () => {
        T.picked = picked ? T.picked.filter((x) => x !== a.id) : [...T.picked, a.id];
        paintBody();
        onPickChange();
      },
    });
    const slot = T.picked.indexOf(a.id) + 1;
    return h("tr", { class: ref ? "ref" : null },
      h("td", { class: "pick-col" }, box, slot ? h("i", { class: "key", style: { background: `var(--s${slot})` } }) : null),
      TOWN_COLS.map((c) => {
        const v = c.get(a);
        if (c.key === "label") return h("td", { class: "area-name", text: v });
        if (c.key === "group") return h("td", { class: "dim", text: v });
        if (v == null) return h("td", { class: "dim", text: "—" });
        if (c.bar && !ref) return changeCell(v, maxOf(c.key), c.cell(v));
        return h("td", { text: c.cell(v) });
      }));
  };

  const paintBody = () => {
    const col = TOWN_COLS.find((c) => c.key === T.sort);
    const rows = L.areas
      .filter((a) => !T.group || a.group === T.group)
      .sort((a, b) => {
        const va = col.get(a);
        const vb = col.get(b);
        if (va == null && vb == null) return 0;
        if (va == null) return 1;
        if (vb == null) return -1;
        return (typeof va === "string" ? va.localeCompare(vb) : va - vb) * T.dir;
      });
    body.replaceChildren(...rows.map((a) => row(a, false)));
    refBody.replaceChildren(...(L.benchmarks || []).map((b) => row({ ...b, label: `${b.name} (reference)` }, true)));
  };

  const groups = [["", "All"], ["town", "Towns"], ["neighborhood", `${L.neighborhood_city} neighborhoods`]];
  const seg = h("div", { class: "seg", role: "group", "aria-label": "Show" },
    groups.map(([key, label]) => h("button", {
      type: "button", "aria-pressed": T.group === key ? "true" : "false",
      onclick: (e) => {
        T.group = key;
        seg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === e.currentTarget)));
        paintBody();
      },
    }, label)));

  paintHead();
  paintBody();
  return h("section", { "aria-labelledby": "towns-table-h" },
    h("div", { class: "section-head" },
      h("h2", { id: "towns-table-h", text: "One-year and five-year change" }),
      h("p", { text: `Typical home value and rent, ${monthLabel(mIdx(L.month))}. Tick up to ${TOWN_PICK_MAX} rows to chart them.` })),
    h("div", { class: "controls" }, seg, h("span", { class: "spacer" }),
      h("a", { class: "btn", href: "data/towns.csv", download: "target-towns.csv" }, icon("download", 16), "Download CSV")),
    h("div", { class: "table-wrap" }, h("table", { class: "rank-table towns-table" }, h("thead", {}, headRow), body, refBody)));
}

async function drawTownChart(host, token) {
  const L = S.local;
  const T = S.towns;
  const key = T.metric;
  const ds = S.datasets[key];
  const picked = T.picked.map((id) => L.areas.find((a) => a.id === id)).filter(Boolean);
  if (!picked.length) {
    host.replaceChildren(h("p", { class: "chart-note", text: "Tick a row in the table below to chart it." }));
    return;
  }
  let data;
  try {
    data = await Promise.all(picked.map((a) => loadLocalSeries(a.id)));
  } catch (e) {
    if (token === S.token) host.replaceChildren(h("p", { class: "error", text: `Chart data didn't load (${e.message}).` }));
    return;
  }
  if (token !== S.token) return;
  const withData = picked.map((a, i) => ({ a, s: data[i]?.[key], slot: i + 1 })).filter((x) => x.s);
  const missing = picked.filter((a, i) => !data[i]?.[key]).map((a) => a.label);
  const notes = missing.length ? [`Zillow has no ${ds.label.toLowerCase()} figures for ${missing.join(", ")}.`] : [];
  if (!withData.length) {
    host.replaceChildren(...notes.map((n) => h("p", { class: "chart-note", text: n })));
    return;
  }
  const x1 = Math.max(...withData.map((x) => mIdx(x.s.start) + x.s.values.length - 1));
  const months = RANGES.find((r) => r[0] === S.range)[2];
  const x0 = months ? x1 - months + 1 : Math.min(...withData.map((x) => mIdx(x.s.start)));
  const series = withData.map((x) => ({ id: x.a.id, name: x.a.label, slot: x.slot, points: sliceSeries(x.s, x0, x1) }));
  const chartHost = h("div", { class: "chart" });
  host.replaceChildren(
    h("div", { class: "legend" }, series.map((s) => h("span", {}, h("i", { class: "key", style: { background: `var(--s${s.slot})` } }), s.name))),
    chartHost,
    ...notes.map((n) => h("p", { class: "chart-note", text: n })));
  requestAnimationFrame(() =>
    lineChart(chartHost, {
      series, x0, x1,
      label: `${ds.label}, ${monthLabel(x0)} to ${monthLabel(x1)}: ${series.map((s) => s.name).join(", ")}`,
      formatTick: (v, top) => fmt(ds.unit, v, ds.unit === "usd" || top >= 10000 ? "short" : "full"),
      formatValue: (v) => fmt(ds.unit, v, "full"),
    }));
}

function renderTowns(focusId) {
  const token = ++S.token;
  const L = S.local;
  document.title = `Target towns · ${S.meta.site_title}`;
  if (!L || !L.areas?.length) {
    mount(h("a", { class: "back", href: "#/" }, "← Home"),
      h("h1", { text: "Target towns" }),
      h("p", { class: "lede", text: "No town data yet. List towns under \"local_areas\" in config.json, then run the \"Update data and publish site\" workflow." }));
    return;
  }
  const T = S.towns;
  const ids = new Set(L.areas.map((a) => a.id));
  if (!T.picked) T.picked = L.areas.slice(0, TOWN_PICK_MAX).map((a) => a.id);
  T.picked = T.picked.filter((id) => ids.has(id));
  if (focusId && ids.has(focusId) && !T.picked.includes(focusId)) T.picked = [focusId, ...T.picked].slice(0, TOWN_PICK_MAX);

  const chartBox = h("div", {}, h("p", { class: "loading", text: "Loading chart…" }));
  const redraw = () => drawTownChart(chartBox, S.token);
  const metricSeg = h("div", { class: "seg", role: "group", "aria-label": "Figure" },
    [["zhvi", "Home value"], ["zori", "Rent"]].map(([key, label]) => h("button", {
      type: "button", "aria-pressed": T.metric === key ? "true" : "false",
      onclick: (e) => {
        T.metric = key;
        metricSeg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === e.currentTarget)));
        redraw();
      },
    }, label)));
  const rangeSeg = h("div", { class: "seg", role: "group", "aria-label": "Time range" },
    RANGES.map(([key, label]) => h("button", {
      type: "button", "aria-pressed": S.range === key ? "true" : "false",
      onclick: (e) => {
        S.range = key;
        rangeSeg.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b === e.currentTarget)));
        redraw();
      },
    }, label)));

  const towns = L.areas.filter((a) => a.group === "town").length;
  const hoods = L.areas.length - towns;
  const A = S.alerts?.local_alerts;
  const month = monthLabel(mIdx(L.month));
  const sources = (L.sources || []).map((s) => safeUrl(s.url)).filter(Boolean);

  mount(
    h("a", { class: "back", href: "#/" }, "← Home"),
    h("section", {},
      h("h1", { text: "Target towns" }),
      h("p", { class: "lede", text: `Zillow's typical home value and rent for ${towns} towns and cities${hoods ? ` and ${hoods} ${L.neighborhood_city} neighborhoods` : ""}, with one-year and five-year change. Data through ${month}.` })),
    h("section", { "aria-labelledby": "towns-alerts-h" },
      h("div", { class: "section-head" },
        h("h2", { id: "towns-alerts-h", text: "Alerts for your towns" }),
        h("p", { text: `What stood out in the ${month} data. These are also in the monthly alert issue.` })),
      A?.length ? alertList(A) : h("p", { class: "alerts-empty", text: `Nothing unusual in the ${month} data for your target towns.` })),
    h("section", { "aria-labelledby": "towns-chart-h" },
      h("div", { class: "section-head" }, h("h2", { id: "towns-chart-h", text: "Trend" })),
      h("div", { class: "filter-row", style: { marginTop: "0" } },
        h("div", {}, h("span", { class: "filter-label", text: "Figure" }), metricSeg),
        h("div", {}, h("span", { class: "filter-label", text: "Range" }), rangeSeg)),
      h("article", { class: "chart-card" }, chartBox)),
    townsTable(redraw),
    h("dl", { class: "notes" },
      h("dt", { text: "Typical home value" }),
      h("dd", { text: `${S.datasets.zhvi?.note || "Zillow Home Value Index (ZHVI)."} Shown for each town and for ${L.neighborhood_city} neighborhoods as Zillow draws them.` }),
      h("dt", { text: "Typical rent" }),
      h("dd", { text: `${S.datasets.zori?.note || "Zillow Observed Rent Index (ZORI)."} Zillow publishes rents for towns and cities but not for neighborhoods, and only where it has enough listings, so some towns have a short rent history or none.` }),
      h("dt", { text: "1-yr and 5-yr change" }),
      h("dd", { text: "Change in the latest month's value from the same month one and five years earlier. Blank when Zillow's series doesn't reach back that far." }),
      h("dt", { text: "Gross rent yield" }),
      h("dd", { text: "Typical yearly rent divided by typical home value. A quick screen only." }),
      h("dt", { text: "Which places are listed" }),
      h("dd", {}, "Set under \"local_areas\" in config.json.",
        sources.length ? [" Zillow files: ", sources.flatMap((u, i) => [i ? ", " : "", h("a", { href: u, target: "_blank", rel: "noopener", text: u.split("/").pop() })]), "."] : null)),
  );
  redraw();
  if (focusId) document.querySelector(".towns-table")?.scrollIntoView({ block: "nearest" });
}

// ------------------------------------------------------------------ boot

function route() {
  const town = location.hash.match(/^#\/towns(?:\/(\d+))?/);
  if (town) {
    renderTowns(town[1]);
    window.scrollTo(0, 0);
    return;
  }
  const match = location.hash.match(/^#\/metro\/(\d+)/);
  const metro = match && S.byId.get(match[1]);
  if (metro) renderMetro(metro);
  else {
    S.token++;
    renderHome();
  }
  window.scrollTo(0, 0);
}

function renderFooter() {
  const f = document.getElementById("footer");
  const updated = S.meta.updated_at ? new Date(S.meta.updated_at).toLocaleDateString("en-US", { dateStyle: "long" }) : null;
  const ext = { target: "_blank", rel: "noopener" };
  f.replaceChildren(...[
    h("p", {},
      "Data: ",
      h("a", { href: safeUrl(S.meta.source_page) || "https://www.zillow.com/research/data/", ...ext, text: "Zillow Research" }),
      " public housing data. Figures are Zillow's indexes and estimates, not appraisals."),
    S.meta.photos_enabled
      ? h("p", {}, "Photos: Wikipedia lead images from Wikimedia Commons. Each photo's author and license is credited beside it.")
      : null,
    h("p", {}, `Refreshed automatically with GitHub Actions${updated ? `. Last data change: ${updated}` : ""}. `,
      h("a", { href: "data/latest.csv", download: "housing-market-latest.csv", text: "Download the latest figures (CSV)" }), "."),
  ].filter(Boolean));
}

async function init() {
  try {
    const [meta, metros] = await Promise.all([getJSON("data/meta.json"), getJSON("data/metros.json")]);
    S.meta = meta;
    S.metros = metros;
    for (const m of metros) S.byId.set(m.id, m);
    for (const d of meta.datasets) S.datasets[d.key] = d;
    S.alerts = await getJSON("data/alerts.json").catch(() => null); // optional: older data has none
    S.local = meta.has_local ? await getJSON("data/local.json").catch(() => null) : null;
    S.properties = loadProperties(await getJSON("properties.json").catch(() => null));
  } catch (e) {
    app.replaceChildren(h("p", { class: "error", text: `The housing data didn't load (${e.message}). If you just set up the site, run the "Update data and publish site" workflow once from the Actions tab.` }));
    return;
  }
  document.getElementById("site-title").textContent = S.meta.site_title;
  if (S.local?.areas?.length) {
    document.getElementById("search").before(h("nav", { class: "site-nav", "aria-label": "Pages" }, h("a", { href: "#/towns", text: "Target towns" })));
  }
  combobox(document.getElementById("search"), {
    placeholder: "Search metro areas",
    label: "Search metro areas",
    onPick: (m) => { location.hash = `#/metro/${m.id}`; },
  });
  renderFooter();
  window.addEventListener("hashchange", route);
  route();
}

init();
