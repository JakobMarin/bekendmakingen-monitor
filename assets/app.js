/* Bekendmakingen-monitor Stedin hoogspanning — kaart.
 * Leest live uit Supabase (view public.meldingen_kaart) met de publishable key.
 * Het Stedin-hoogspanningsnet en de zone van 100 m komen uit statische, vereenvoudigde GeoJSON
 * (data/hoogspanning.geojson en data/zone_100m.geojson); de tabel public.assets blijft afgeschermd.
 * Meldingen in CFG.vormKlassen met een vlak/lijn (vorm_geojson) worden als vorm getekend. */
(function () {
  "use strict";
  const CFG = window.MONITOR_CONFIG;
  const KLEUR = { "hoog": "#c62828", "middel": "#ef6c00", "laag": "#f9a825", "niet relevant": "#78909c" };
  const RADIUS = { "hoog": 12, "middel": 9, "laag": 9, "niet relevant": 8 };
  const ORDE = ["hoog", "middel", "laag", "niet relevant"];
  const MAANDEN = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus",
    "september", "oktober", "november", "december"];

  const visible = new Set(ORDE);
  // Gedeeld met assets/lijst.js (tabblad 'Lijst').
  let klaarResolve;
  window.MONITOR = { data: [], klaar: new Promise(r => { klaarResolve = r; }), toonOpKaart: null };
  const markersById = new Map();
  const vormenById = new Map();   // kenmerk -> L.GeoJSON (alleen klassen in CFG.vormKlassen met vlak/lijn)
  const VORM_KLASSEN = new Set(CFG.vormKlassen || ["hoog"]);
  const VORM_MIN_PX = CFG.vormMinPixels || 14;
  let data = [];
  let modus = "alle";          // "buffer" of "alle"
  let bufferBeschikbaar = false;

  const $ = id => document.getElementById(id);
  function escapeHtml(s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function nlDatum(iso) {
    if (!iso) return "";
    const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
    return d + " " + MAANDEN[m - 1] + " " + y;
  }
  function veiligeUrl(u) { return /^https:\/\//i.test(u || "") ? u : null; }
  function badgeClass(k) { return k === "niet relevant" ? "niet" : k; }
  function badge(k) { return '<span class="badge ' + badgeClass(k) + '">' + escapeHtml(k || "?") + "</span>"; }
  function setStatus(tekst, soort) { const el = $("status"); el.textContent = tekst; el.className = "status" + (soort ? " " + soort : ""); }

  function normaliseer(r) {
    let g = r.geojson;
    if (typeof g === "string") { try { g = JSON.parse(g); } catch (e) { g = null; } }
    if (!g && r.geom && r.geom.type) g = r.geom;
    let lat = null, lon = null;
    if (g && g.type === "Point" && Array.isArray(g.coordinates)) { lon = +g.coordinates[0]; lat = +g.coordinates[1]; }
    const ok = Number.isFinite(lat) && Number.isFinite(lon);
    let vorm = r.vorm_geojson;
    if (typeof vorm === "string") { try { vorm = JSON.parse(vorm); } catch (e) { vorm = null; } }
    if (!vorm || !vorm.type || vorm.type === "Point" || vorm.type === "MultiPoint") vorm = null;
    return Object.assign({}, r, {
      inschatting: ORDE.includes(r.inschatting) ? r.inschatting : "niet relevant",
      relevantie_score: r.relevantie_score == null ? 0 : r.relevantie_score,
      lat: ok ? lat : null, lon: ok ? lon : null, heeft_coordinaat: ok, vorm: vorm,
      datum: r.datum || "", datum_nl: nlDatum(r.datum)
    });
  }

  async function laad() {
    // PostgREST levert max. 1000 rijen per verzoek: pagineren.
    const PAGINA = 1000;
    const headers = { apikey: CFG.publishableKey, Authorization: "Bearer " + CFG.publishableKey, Accept: "application/json" };
    try {
      let rows = [];
      for (let offset = 0; ; offset += PAGINA) {
        const url = CFG.supabaseUrl + "/rest/v1/" + CFG.view + "?select=*&order=kenmerk.asc&limit=" + PAGINA + "&offset=" + offset;
        const res = await fetch(url, { headers });
        if (!res.ok) throw new Error("HTTP " + res.status);
        const deel = await res.json();
        rows = rows.concat(deel);
        if (deel.length < PAGINA) break;
      }
      return { rows, bron: "live" };
    } catch (e) {
      const res = await fetch(CFG.fallbackGeojson, { cache: "no-store" });
      if (!res.ok) throw e;
      const fc = await res.json();
      const vormen = new Map();
      try {
        const rv = await fetch(CFG.fallbackVormen, { cache: "no-store" });
        if (rv.ok) (await rv.json()).features.forEach(f => vormen.set(f.properties.kenmerk, f.geometry));
      } catch (e2) { /* zonder vormen verder */ }
      return { rows: fc.features.map(f => Object.assign({}, f.properties, { geojson: f.geometry, vorm_geojson: vormen.get(f.properties.kenmerk) || null })), bron: "geojson" };
    }
  }

  // ---------------------------------------------------------------- kaart ---
  const map = L.map("map", { zoomSnap: 0.25, maxZoom: 21 }).setView([51.95, 4.5], 9);

  // Basiskaarten (radiokeuze in de lagenknop). Tegels gecontroleerd: BRT 0–19, luchtfoto 0–21, Esri tot 19 (daarna overzoom).
  const BASISKAART_OPSLAAN = "monitor-basiskaart";
  const BASISKAART_NAMEN = { brt: "Kaart (PDOK BRT)", luchtfoto: "Luchtfoto (PDOK)", esri: "Satelliet (Esri)" };
  const LUCHTFOTO_IDS = new Set(["luchtfoto", "esri"]);
  const BASISKAARTEN = {
    brt: L.tileLayer("https://service.pdok.nl/brt/achtergrondkaart/wmts/v2_0/standaard/EPSG:3857/{z}/{x}/{y}.png", {
      maxZoom: 21, maxNativeZoom: 19,
      attribution: 'Kaart: <a href="https://www.pdok.nl/">PDOK</a> / <a href="https://www.kadaster.nl/">Kadaster</a> (BRT-Achtergrondkaart, <a href="https://creativecommons.org/licenses/by/4.0/deed.nl">CC BY 4.0</a>)'
    }),
    luchtfoto: L.tileLayer("https://service.pdok.nl/hwh/luchtfotorgb/wmts/v1_0/Actueel_orthoHR/EPSG:3857/{z}/{x}/{y}.jpeg", {
      maxZoom: 21, maxNativeZoom: 21,
      attribution: 'Luchtfoto: <a href="https://www.pdok.nl/">PDOK</a> / Beeldmateriaal Nederland (<a href="https://creativecommons.org/licenses/by/4.0/deed.nl">CC BY 4.0</a>)'
    }),
    esri: L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", {
      maxZoom: 21, maxNativeZoom: 19,
      attribution: 'Beeld: Esri, Maxar, Earthstar Geographics en de GIS-gebruikersgemeenschap'
    })
  };
  function basiskaartIdVanLaag(laag) {
    return Object.keys(BASISKAARTEN).find(k => BASISKAARTEN[k] === laag);
  }
  let actieveBasiskaart = "brt";
  try {
    const opgeslagen = localStorage.getItem(BASISKAART_OPSLAAN);
    if (opgeslagen && BASISKAARTEN[opgeslagen]) actieveBasiskaart = opgeslagen;
  } catch (e) { /* privémodus */ }
  BASISKAARTEN[actieveBasiskaart].addTo(map);

  // Lagenvolgorde: achtergrond (tilePane 200) < kadastrale kaart < zone 100 m < lijn < meldingen (markerPane, z 600).
  map.createPane("kadasterPane").style.zIndex = 350;
  map.getPane("kadasterPane").style.pointerEvents = "none";
  map.createPane("zonePane").style.zIndex = 410;
  map.createPane("lijnPane").style.zIndex = 420;
  map.getPane("zonePane").style.pointerEvents = "none";
  map.createPane("vormPane").style.zIndex = 450;   // boven net/zone, onder de stippen (markerPane 600)
  const vormRenderer = L.svg({ pane: "vormPane" });
  const vormGroep = L.layerGroup().addTo(map);
  const zoneLaag = L.layerGroup().addTo(map);
  const lijnLaag = L.layerGroup().addTo(map);

  // Kadastrale kaart (BRK): PDOK WMTS, laag Kadastralekaart, PNG, pas inhoud vanaf zoom 17 (0–16 zijn lege tegels).
  const KADASTER_MIN_ZOOM = 17;
  const KADASTER_OPSLAAN = "monitor-kadaster";
  const kadasterLaag = L.tileLayer(
    "https://service.pdok.nl/kadaster/brk-kadastrale-kaart/wmts/v5_0/Kadastralekaart/EPSG:3857/{z}/{x}/{y}.png",
    {
      pane: "kadasterPane",
      // Geen minZoom op de laag: anders zet Leaflet het vinkje uit tot je al op z17 bent.
      // Tegels onder z17 zijn transparant; de hint wijst erop dat je verder moet inzoomen.
      maxZoom: 21,
      maxNativeZoom: 21,
      attribution: 'Kadastrale kaart: <a href="https://www.pdok.nl/">PDOK</a> / <a href="https://www.kadaster.nl/">Kadaster</a> (<a href="https://creativecommons.org/publicdomain/zero/1.0/deed.nl">CC0</a>)'
    }
  );
  try {
    if (localStorage.getItem(KADASTER_OPSLAAN) === "1") kadasterLaag.addTo(map);
  } catch (e) { /* privémodus */ }

  const overlayLagen = {};
  overlayLagen['<span class="lc-lijn"></span> Hoogspanningsverbinding'] = lijnLaag;
  overlayLagen['<span class="lc-zone"></span> Zone ' + CFG.bufferMeters + " m"] = zoneLaag;
  overlayLagen['<span class="lc-kadaster"></span> <span title="Zichtbaar vanaf zoomniveau 17.">Kadastrale kaart (PDOK)</span>'] = kadasterLaag;
  const basisLagen = {};
  Object.keys(BASISKAART_NAMEN).forEach(k => { basisLagen[BASISKAART_NAMEN[k]] = BASISKAARTEN[k]; });
  L.control.layers(basisLagen, overlayLagen, { collapsed: false, position: "topright" }).addTo(map);

  const KadasterHint = L.Control.extend({
    options: { position: "topright" },
    onAdd: function () {
      const d = L.DomUtil.create("div", "kadaster-hint");
      d.setAttribute("role", "status");
      d.textContent = "Zoom verder in (vanaf niveau 17) om de kadastrale kaart te zien.";
      d.hidden = true;
      return d;
    }
  });
  const kadasterHint = new KadasterHint().addTo(map);
  function updateKadasterHint() {
    const aan = map.hasLayer(kadasterLaag);
    const teVer = map.getZoom() < KADASTER_MIN_ZOOM;
    const el = kadasterHint.getContainer();
    if (el) el.hidden = !(aan && teVer);
  }
  function zetKadasterAan(aan) {
    try { localStorage.setItem(KADASTER_OPSLAAN, aan ? "1" : "0"); } catch (err) { /* privémodus */ }
    updateKadasterHint();
  }
  map.on("overlayadd", function (e) { if (e.layer === kadasterLaag) zetKadasterAan(true); });
  map.on("overlayremove", function (e) { if (e.layer === kadasterLaag) zetKadasterAan(false); });
  map.on("zoomend", updateKadasterHint);
  updateKadasterHint();
  window.MONITOR.map = map;

  // ---------------------------------------------------------------- zoeken (adres + publicatienummer) ---
  const ZOEK_STRAAL_M = 250;
  const ZOEK_LS = "https://api.pdok.nl/bzk/locatieserver/search/v3_1";
  const ZOEK_KENMERK_RE = /^(?:(?:gmb|prb|wsb|stcrt|stb|trb)-)?\d{4}-\d{3,}$/i;
  const ZOEK_PREFIX_RE = /^(?:gmb|prb|wsb|stcrt|stb|trb)-?\d*$/i;
  let zoekTimer = null, zoekAbort = null, zoekItems = [], zoekActief = -1, zoekPin = null;

  function afstandMeter(lat1, lon1, lat2, lon2) {
    const R = 6371000, r = Math.PI / 180;
    const a = Math.sin((lat2 - lat1) * r / 2) ** 2 +
      Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lon2 - lon1) * r / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }
  function puntUitWkt(s) {
    const m = /POINT\s*\(\s*([-\d.]+)\s+([-\d.]+)\s*\)/i.exec(s || "");
    return m ? { lon: +m[1], lat: +m[2] } : null;
  }
  function isKenmerkQuery(q) {
    const n = q.trim().replace(/\s+/g, "-");
    return ZOEK_KENMERK_RE.test(n) || (n.length >= 3 && ZOEK_PREFIX_RE.test(n) && /\d/.test(n));
  }
  function meldingenVoorZoek(q) {
    const raw = q.trim();
    if (raw.length < 2) return [];
    const n = raw.toLowerCase().replace(/\s+/g, "-");
    const tokens = raw.toLowerCase().split(/\s+/).filter(Boolean);
    const kenmerkAchtig = isKenmerkQuery(raw);
    const out = [];
    data.forEach(d => {
      const k = (d.kenmerk || "").toLowerCase();
      let score = 0;
      if (k === n) score = 100;
      else if (n.length >= 4 && (k === n || k.endsWith("-" + n) || k.endsWith(n))) score = 90;
      else if (n.length >= 4 && k.indexOf(n) !== -1) score = 80;
      else if (!kenmerkAchtig && tokens.length) {
        const hay = ((d.kenmerk || "") + " " + (d.titel || "") + " " + (d.locatie || "")).toLowerCase();
        if (tokens.every(t => hay.indexOf(t) !== -1)) score = 40 + (hay.indexOf(tokens[0]) === 0 ? 10 : 0);
      }
      if (score) out.push({ soort: "melding", score: score, d: d });
    });
    out.sort((a, b) => b.score - a.score || a.d.kenmerk.localeCompare(b.d.kenmerk));
    return out.slice(0, 8);
  }
  async function suggestAdressen(q, signal) {
    const u = new URL(ZOEK_LS + "/suggest");
    u.searchParams.set("q", q);
    u.searchParams.set("fq", "type:(adres OR woonplaats OR postcode OR weg)");
    u.searchParams.set("rows", "6");
    const res = await fetch(u.toString(), { signal: signal, headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const json = await res.json();
    return ((json.response && json.response.docs) || []).map(doc => ({ soort: "adres", doc: doc }));
  }
  async function lookupAdres(id) {
    const u = new URL(ZOEK_LS + "/lookup");
    u.searchParams.set("id", id);
    const res = await fetch(u.toString(), { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const json = await res.json();
    const doc = json.response && json.response.docs && json.response.docs[0];
    if (!doc) throw new Error("Adres niet gevonden");
    const p = puntUitWkt(doc.centroide_ll);
    if (!p || !Number.isFinite(p.lat)) throw new Error("Geen coördinaat voor dit adres");
    return { doc: doc, lat: p.lat, lon: p.lon };
  }

  function zoekEls() {
    return {
      wr: document.querySelector(".kaart-zoek"),
      input: $("kaart-zoek-in"),
      lijst: $("kaart-zoek-lijst"),
      status: $("kaart-zoek-status"),
      buurt: $("kaart-zoek-buurt")
    };
  }
  function zoekStatus(tekst, soort) {
    const el = zoekEls().status;
    if (!el) return;
    el.textContent = tekst || "";
    el.className = "kaart-zoek-status" + (soort ? " " + soort : "");
    el.hidden = !tekst;
  }
  function sluitZoekLijst() {
    const { input, lijst } = zoekEls();
    if (lijst) { lijst.hidden = true; lijst.innerHTML = ""; }
    if (input) input.setAttribute("aria-expanded", "false");
    zoekItems = [];
    zoekActief = -1;
  }
  function zetZoekActief(i) {
    zoekActief = i;
    const { lijst } = zoekEls();
    if (!lijst) return;
    lijst.querySelectorAll("[role='option']").forEach((el, idx) => {
      el.setAttribute("aria-selected", idx === i ? "true" : "false");
      if (idx === i) el.scrollIntoView({ block: "nearest" });
    });
  }
  function tekenZoekLijst() {
    const { input, lijst } = zoekEls();
    if (!lijst) return;
    lijst.innerHTML = "";
    if (!zoekItems.length) { lijst.hidden = true; input.setAttribute("aria-expanded", "false"); return; }
    zoekItems.forEach((it, i) => {
      const li = document.createElement("li");
      li.setAttribute("role", "option");
      li.id = "kaart-zoek-opt-" + i;
      li.setAttribute("aria-selected", i === zoekActief ? "true" : "false");
      if (it.soort === "melding") {
        li.className = "is-melding";
        li.innerHTML = '<span class="zk-soort">Melding</span><span class="zk-hoofd">' + escapeHtml(it.d.kenmerk) +
          "</span><span class=\"zk-sub\">" + badge(it.d.inschatting) + " " + escapeHtml(it.d.titel || "") + "</span>";
      } else {
        const typ = it.doc.type || "adres";
        const label = typ === "woonplaats" ? "Woonplaats" : typ === "postcode" ? "Postcode" : typ === "weg" ? "Weg" : "Adres";
        li.className = "is-adres";
        li.innerHTML = '<span class="zk-soort">' + escapeHtml(label) + '</span><span class="zk-hoofd">' +
          escapeHtml(it.doc.weergavenaam || "") + "</span>";
      }
      li.addEventListener("mousedown", ev => { ev.preventDefault(); kiesZoekItem(it); });
      li.addEventListener("mouseenter", () => zetZoekActief(i));
      lijst.appendChild(li);
    });
    lijst.hidden = false;
    input.setAttribute("aria-expanded", "true");
    input.setAttribute("aria-activedescendant", zoekActief >= 0 ? "kaart-zoek-opt-" + zoekActief : "");
  }
  function verbergZoekBuurt() {
    const { buurt } = zoekEls();
    if (buurt) { buurt.hidden = true; buurt.innerHTML = ""; }
  }
  function wisZoekPin() {
    if (zoekPin) { map.removeLayer(zoekPin); zoekPin = null; }
  }

  function toonMeldingVanZoek(kenmerk) {
    verbergZoekBuurt();
    sluitZoekLijst();
    toonView("kaart");
    window.MONITOR.klaar.then(() => {
      setTimeout(() => { map.invalidateSize(); toonOpKaart(kenmerk); }, 30);
    });
  }

  function meldingenBinnenStraal(lat, lon, straal) {
    return data.filter(d => d.heeft_coordinaat)
      .map(d => ({ d: d, afstand: afstandMeter(lat, lon, d.lat, d.lon) }))
      .filter(x => x.afstand <= straal)
      .sort((a, b) => a.afstand - b.afstand || a.d.kenmerk.localeCompare(b.d.kenmerk));
  }

  function toonAdresOpKaart(lat, lon, naam, type) {
    toonView("kaart");
    const zoom = type === "woonplaats" ? 13 : type === "weg" || type === "postcode" ? 15 : 17;
    map.stop();
    map.setView([lat, lon], zoom, { animate: false });
    wisZoekPin();
    zoekPin = L.marker([lat, lon], {
      icon: L.divIcon({
        className: "zoek-pin-wrap",
        html: '<div class="zoek-pin" title="' + escapeHtml(naam) + '"></div>',
        iconSize: [24, 36], iconAnchor: [12, 34], popupAnchor: [0, -30]
      }),
      zIndexOffset: 1200,
      keyboard: false
    }).addTo(map);
    zoekPin.bindPopup("<strong>" + escapeHtml(naam) + "</strong>", { closeButton: true, autoPan: false }).openPopup();
    const buurt = meldingenBinnenStraal(lat, lon, ZOEK_STRAAL_M);
    const box = zoekEls().buurt;
    if (!box) return;
    if (!buurt.length) {
      box.hidden = false;
      box.innerHTML = "<h3>" + escapeHtml(naam) + "</h3><p class=\"zk-leeg\">Geen meldingen binnen " + ZOEK_STRAAL_M + " m van dit punt.</p>";
      zoekStatus("");
      return;
    }
    const ul = document.createElement("ul");
    buurt.forEach(x => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.innerHTML = badge(x.d.inschatting) + '<span class="zk-afstand">' + Math.round(x.afstand) + " m</span>" +
        '<span class="zk-hoofd">' + escapeHtml(x.d.kenmerk) + "</span>" +
        '<span class="zk-sub">' + escapeHtml(x.d.titel || "") + "</span>";
      btn.addEventListener("click", () => toonMeldingVanZoek(x.d.kenmerk));
      li.appendChild(btn);
      ul.appendChild(li);
    });
    box.hidden = false;
    box.innerHTML = "<h3>Meldingen binnen " + ZOEK_STRAAL_M + " m</h3><p class=\"zk-adresnaam\">" + escapeHtml(naam) + "</p>";
    box.appendChild(ul);
    zoekStatus("");
  }

  function kiesZoekItem(it) {
    const { input } = zoekEls();
    sluitZoekLijst();
    if (!it) return;
    if (it.soort === "melding") {
      if (input) input.value = it.d.kenmerk;
      zoekStatus("");
      verbergZoekBuurt();
      toonMeldingVanZoek(it.d.kenmerk);
      return;
    }
    if (input) input.value = it.doc.weergavenaam || input.value;
    zoekStatus("Adres opzoeken…");
    lookupAdres(it.doc.id).then(r => {
      toonAdresOpKaart(r.lat, r.lon, r.doc.weergavenaam || it.doc.weergavenaam, r.doc.type || it.doc.type);
    }).catch(err => zoekStatus("Adres kon niet worden opgezocht (" + err.message + ").", "err"));
  }

  function voerZoekopdrachtUit() {
    const { input } = zoekEls();
    const q = (input && input.value || "").trim();
    if (!q) { zoekStatus("Vul een adres of publicatienummer in."); return; }
    if (zoekActief >= 0 && zoekItems[zoekActief]) { kiesZoekItem(zoekItems[zoekActief]); return; }
    if (zoekItems.length === 1) { kiesZoekItem(zoekItems[0]); return; }
    const treffers = meldingenVoorZoek(q);
    if (isKenmerkQuery(q) || ZOEK_KENMERK_RE.test(q.trim().replace(/\s+/g, "-"))) {
      if (treffers.length === 1) { kiesZoekItem(treffers[0]); return; }
      if (treffers.length > 1) {
        zoekItems = treffers;
        zoekActief = 0;
        tekenZoekLijst();
        zoekStatus("Meerdere meldingen gevonden, kies er één.");
        return;
      }
      sluitZoekLijst();
      verbergZoekBuurt();
      zoekStatus("Niet gevonden binnen de meldingen nabij het net.", "err");
      return;
    }
    if (zoekItems.length > 1) {
      zoekActief = zoekItems[0].soort === "melding" ? 0 : 0;
      tekenZoekLijst();
      zoekStatus("Meerdere treffers, kies een melding of een adres.");
      return;
    }
    sluitZoekLijst();
    zoekStatus("Geen adres of publicatienummer gevonden.", "err");
  }

  async function verversZoekSuggesties() {
    const { input } = zoekEls();
    const q = (input && input.value || "").trim();
    verbergZoekBuurt();
    zoekStatus("");
    if (q.length < 2) { sluitZoekLijst(); return; }
    const meldingen = meldingenVoorZoek(q);
    const kenmerkAchtig = isKenmerkQuery(q) && ZOEK_KENMERK_RE.test(q.replace(/\s+/g, "-"));
    let adressen = [];
    if (!kenmerkAchtig && q.length >= 3) {
      if (zoekAbort) zoekAbort.abort();
      zoekAbort = new AbortController();
      try { adressen = await suggestAdressen(q, zoekAbort.signal); }
      catch (e) {
        if (e.name === "AbortError") return;
        zoekStatus("Adreszoeken is nu niet beschikbaar (" + e.message + ").", "err");
      }
    }
    zoekItems = meldingen.concat(adressen);
    zoekActief = zoekItems.length ? 0 : -1;
    tekenZoekLijst();
    if (!zoekItems.length) {
      if (kenmerkAchtig) zoekStatus("Niet gevonden binnen de meldingen nabij het net.", "err");
      else zoekStatus("Geen suggesties. Druk op Enter om te zoeken.");
    }
  }

  function bouwZoekvenster() {
    const ZoekCtrl = L.Control.extend({
      options: { position: "topleft" },
      onAdd: function () {
        const wrap = L.DomUtil.create("div", "kaart-zoek-ctrl leaflet-control");
        wrap.innerHTML =
          '<form class="kaart-zoek" role="search" action="#">' +
            '<label class="kaart-zoek-label" for="kaart-zoek-in">Zoeken</label>' +
            '<div class="kaart-zoek-rij">' +
              '<input type="search" id="kaart-zoek-in" placeholder="Adres of publicatienummer…" autocomplete="off" ' +
                'aria-label="Zoek een adres of publicatienummer" aria-autocomplete="list" aria-controls="kaart-zoek-lijst" aria-expanded="false">' +
              '<button type="submit" class="kaart-zoek-btn">Zoek</button>' +
            "</div>" +
            '<ul id="kaart-zoek-lijst" role="listbox" hidden></ul>' +
            '<p id="kaart-zoek-status" class="kaart-zoek-status" role="status" hidden></p>' +
            '<div id="kaart-zoek-buurt" class="kaart-zoek-buurt" hidden></div>' +
          "</form>";
        L.DomEvent.disableClickPropagation(wrap);
        L.DomEvent.disableScrollPropagation(wrap);
        return wrap;
      }
    });
    new ZoekCtrl().addTo(map);
    const { wr, input } = zoekEls();
    if (!wr || !input) return;
    wr.addEventListener("submit", ev => { ev.preventDefault(); voerZoekopdrachtUit(); });
    input.addEventListener("input", () => {
      clearTimeout(zoekTimer);
      zoekTimer = setTimeout(verversZoekSuggesties, 300);
    });
    input.addEventListener("keydown", ev => {
      if (ev.key === "ArrowDown") {
        ev.preventDefault();
        if (!zoekItems.length) return;
        zetZoekActief((zoekActief + 1) % zoekItems.length);
        tekenZoekLijst();
      } else if (ev.key === "ArrowUp") {
        ev.preventDefault();
        if (!zoekItems.length) return;
        zetZoekActief((zoekActief - 1 + zoekItems.length) % zoekItems.length);
        tekenZoekLijst();
      } else if (ev.key === "Escape") {
        sluitZoekLijst();
        zoekStatus("");
      }
    });
    input.addEventListener("blur", () => { setTimeout(sluitZoekLijst, 180); });
  }
  bouwZoekvenster();


  let zoneGeo = null, lijnCasing = null, lijnKern = null;
  function isLuchtfoto() { return LUCHTFOTO_IDS.has(actieveBasiskaart); }
  function pasOverlayStijlAan() {
    const lucht = isLuchtfoto();
    map.getContainer().classList.toggle("basiskaart-luchtfoto", lucht);
    if (zoneGeo) zoneGeo.setStyle({ color: "#66bd63", weight: lucht ? 1.25 : 1, opacity: lucht ? 0.85 : 0.6, fillColor: "#a6d96a", fillOpacity: lucht ? 0.4 : 0.35 });
    if (lijnCasing) lijnCasing.setStyle({ color: "#ffffff", weight: lucht ? 7 : 5.5, opacity: lucht ? 0.95 : 0.8, lineCap: "round", lineJoin: "round" });
    if (lijnKern) lijnKern.setStyle({ color: "#1a9641", weight: lucht ? 3.1 : 2.75, opacity: 0.95, lineCap: "round", lineJoin: "round" });
    vormenById.forEach(v => stijlVorm(v, v.options.klasse, !!v._actief));
  }
  map.on("baselayerchange", function (e) {
    const id = basiskaartIdVanLaag(e.layer);
    if (!id) return;
    actieveBasiskaart = id;
    try { localStorage.setItem(BASISKAART_OPSLAAN, id); } catch (err) { /* privémodus */ }
    pasOverlayStijlAan();
  });
  map.getContainer().classList.toggle("basiskaart-luchtfoto", isLuchtfoto());

  const NetLaden = L.Control.extend({
    options: { position: "topright" },
    onAdd: function () { const d = L.DomUtil.create("div", "net-laden"); d.textContent = "Net laden…"; return d; }
  });
  const netLaden = new NetLaden().addTo(map);

  async function laadNet() {
    const haal = url => fetch(url).then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
    try {
      const [zone, lijnen] = await Promise.all([haal("data/zone_100m.geojson"), haal("data/hoogspanning.geojson")]);
      const lucht = isLuchtfoto();
      zoneGeo = L.geoJSON(zone, {
        pane: "zonePane", interactive: false, renderer: L.canvas({ pane: "zonePane" }),
        style: { color: "#66bd63", weight: lucht ? 1.25 : 1, opacity: lucht ? 0.85 : 0.6, fillColor: "#a6d96a", fillOpacity: lucht ? 0.4 : 0.35 }
      }).addTo(zoneLaag);
      // Witte rand onder de groene lijn, zodat die op de luchtfoto leesbaar blijft.
      lijnCasing = L.geoJSON(lijnen, {
        pane: "lijnPane", interactive: false, renderer: L.canvas({ pane: "lijnPane" }),
        style: { color: "#ffffff", weight: lucht ? 7 : 5.5, opacity: lucht ? 0.95 : 0.8, lineCap: "round", lineJoin: "round" }
      }).addTo(lijnLaag);
      lijnKern = L.geoJSON(lijnen, {
        pane: "lijnPane", renderer: L.canvas({ pane: "lijnPane", tolerance: 4 }),
        style: { color: "#1a9641", weight: lucht ? 3.1 : 2.75, opacity: 0.95, lineCap: "round", lineJoin: "round" },
        onEachFeature: (f, l) => { if (f.properties && f.properties.naam) l.bindTooltip(escapeHtml(f.properties.naam), { sticky: true }); }
      }).addTo(lijnLaag);
      map.removeControl(netLaden);
    } catch (e) {
      const el = netLaden.getContainer();
      el.textContent = "Net kon niet worden geladen (" + e.message + ")";
      el.classList.add("err");
    }
  }
  laadNet();

  const clusters = L.markerClusterGroup({
    maxClusterRadius: 36, spiderfyOnMaxZoom: true, spiderfyDistanceMultiplier: 1.7, showCoverageOnHover: false,
    iconCreateFunction: function (cluster) {
      let best = -1, kleur = KLEUR["niet relevant"];
      cluster.getAllChildMarkers().forEach(m => { const s = m.options.relevantie_score || 0; if (s > best) { best = s; kleur = KLEUR[m.options.klasse]; } });
      const n = cluster.getChildCount(), size = n > 8 ? 40 : n > 3 ? 34 : 30;
      return L.divIcon({ html: '<div class="cluster-icon" style="width:' + size + "px;height:" + size + "px;line-height:" + (size - 6) + "px;background:" + kleur + '">' + n + "</div>", className: "", iconSize: [size, size] });
    }
  });
  map.addLayer(clusters);

  function divIcon(klasse, active) {
    const size = (RADIUS[klasse] || 8) * 2 + (active ? 3 : 0);
    return L.divIcon({
      html: '<div class="marker-core" style="width:' + size + "px;height:" + size + "px;background:" + KLEUR[klasse] + ";" +
        (active ? "box-shadow:0 0 0 3px rgba(27,42,74,0.55),0 1px 3px rgba(0,0,0,0.25);" : "") + '"></div>',
      className: "", iconSize: [size, size], iconAnchor: [size / 2, size / 2], popupAnchor: [0, -size / 2]
    });
  }

  function kleurDonker(hex) {
    const n = parseInt(hex.slice(1), 16), f = 0.62;
    return "rgb(" + Math.round((n >> 16) * f) + "," + Math.round(((n >> 8) & 255) * f) + "," + Math.round((n & 255) * f) + ")";
  }
  function stijlVorm(groep, klasse, actief) {
    const kleur = KLEUR[klasse], rand = kleurDonker(kleur), lucht = isLuchtfoto();
    groep.eachLayer(function stijl(l) {
      if (l.eachLayer && !(l instanceof L.Path)) { l.eachLayer(stijl); return; }
      if (l instanceof L.Polygon) l.setStyle({ color: lucht ? "#fff" : rand, weight: actief ? 3.5 : (lucht ? 2.2 : 1.5), opacity: 0.95, fillColor: kleur, fillOpacity: actief ? 0.5 : (lucht ? 0.42 : 0.35) });
      else if (l instanceof L.Polyline) l.setStyle({ color: kleur, weight: actief ? 6 : (lucht ? 5 : 4), opacity: actief ? 1 : 0.85 });
    });
  }
  // Toon de vorm alleen als die op het scherm groot genoeg is; anders blijft het een stip.
  function alsVorm(d) {
    const v = vormenById.get(d.kenmerk);
    if (!v) return false;
    const b = v.getBounds();
    const a = map.project(b.getNorthWest()), c = map.project(b.getSouthEast());
    return Math.max(Math.abs(c.x - a.x), Math.abs(c.y - a.y)) >= VORM_MIN_PX;
  }

  const legend = L.control({ position: "bottomleft" });
  legend.onAdd = function () {
    const div = L.DomUtil.create("div", "legend");
    div.innerHTML = "<h3>Legenda</h3>" +
      '<div class="row"><i style="width:16px;height:16px;background:#c62828"></i> hoog</div>' +
      '<div class="row"><i style="width:13px;height:13px;background:#ef6c00"></i> middel</div>' +
      '<div class="row"><i style="width:13px;height:13px;background:#f9a825"></i> laag</div>' +
      '<div class="row"><i style="width:11px;height:11px;background:#78909c"></i> niet relevant</div>' +
      '<div class="row"><i class="lg-lijn"></i> Hoogspanningsverbinding</div>' +
      '<div class="row"><i class="lg-zone"></i> Zone ' + CFG.bufferMeters + ' m</div>' +
      '<div class="row"><i class="lg-kadaster"></i> Kadastrale kaart (vanaf zoom 17)</div>' +
      '<p class="note">' + escapeHtml(Array.from(VORM_KLASSEN).join(", ")) + ': als vlak of lijn uit de publicatie (bij inzoomen); zonder vlak/lijn of te klein: stip.</p>';
    return div;
  };
  legend.addTo(map);

  // ---------------------------------------------------------------- details -
  function bufferTekst(d) {
    if (d.binnen_buffer_100m == null) return "nog niet berekend";
    return (d.binnen_buffer_100m ? "ja" : "nee") + (d.afstand_tot_asset_m == null ? "" : " (" + Math.round(d.afstand_tot_asset_m) + " m van het net)");
  }
  function regel(label, waarde, leeg, popup) {
    const isLeeg = waarde == null || String(waarde).trim() === "";
    const inhoud = isLeeg ? '<span class="muted">' + escapeHtml(leeg || "—") + "</span>" : escapeHtml(waarde);
    return popup ? '<div class="row"><span class="lbl">' + escapeHtml(label) + ": </span>" + inhoud + "</div>"
      : "<dt>" + escapeHtml(label) + "</dt><dd>" + inhoud + "</dd>";
  }
  function velden(d, popup) {
    let h = "";
    h += regel("Kenmerk", d.kenmerk, "", popup);
    h += regel("Datum", d.datum_nl, "", popup);
    h += regel("Eerste inschatting", d.inschatting + " (score " + d.relevantie_score + ")", "", popup);
    h += regel("Bron", d.bron, "", popup);
    h += regel("Type", d.type, "", popup);
    if (!popup) h += regel("Titel", d.titel, "", popup);
    h += regel("Locatie", d.locatie, "", popup);
    h += regel("Wat er gebeurt / toelichting", d.toelichting, "", popup);
    h += regel("Waarom deze inschatting", d.waarom, "", popup);
    if (d.ontbreekt && String(d.ontbreekt).trim()) h += regel("Ontbreekt", d.ontbreekt, "", popup);
    h += regel("Binnen " + CFG.bufferMeters + " m van het net", bufferTekst(d), "", popup);
    return h;
  }
  // Attenderingsmail (TEST): afgehandeld door assets/attendering.js via data-attender.
  function attenderKnop(d) {
    return d.heeft_coordinaat ? '<div class="row"><button type="button" class="attender-btn" data-attender="' + escapeHtml(d.kenmerk) +
      '" title="Conceptmail (test) aan het bevoegd gezag namens de Leidingendesk Stedin">✉ Attenderingsmail</button></div>' : "";
  }
  function popupHtml(d) {
    const u = veiligeUrl(d.url);
    return '<div class="popup"><h3>' + escapeHtml(d.titel) + "</h3>" + badge(d.inschatting) + velden(d, true) +
      (u ? '<div class="row"><a href="' + escapeHtml(u) + '" target="_blank" rel="noopener noreferrer">Officiële bekendmaking</a></div>' : "") +
      attenderKnop(d) + "</div>";
  }

  function toonDetail(kenmerk, vanLijst) {
    const d = data.find(x => x.kenmerk === kenmerk);
    if (!d) return;
    const u = veiligeUrl(d.url);
    const el = $("detail");
    el.classList.add("is-open");
    $("list-view").classList.add("is-hidden");
    el.innerHTML = '<button type="button" class="back" id="btn-terug">← Terug naar de lijst</button>' + badge(d.inschatting) +
      "<h2>" + escapeHtml(d.titel) + "</h2><dl>" + velden(d, false) + "</dl>" +
      (u ? '<a class="officieel" href="' + escapeHtml(u) + '" target="_blank" rel="noopener noreferrer">Open officiële bekendmaking</a>' : "") +
      attenderKnop(d);
    $("btn-terug").addEventListener("click", sluitDetail);
    const marker = markersById.get(kenmerk);
    markeerActief(kenmerk);
    const vorm = vormenById.get(kenmerk);
    if (vorm && vanLijst) {
      map.once("moveend", () => {
        if (alsVorm(d)) vorm.openPopup(vorm.getBounds().getCenter());
        else if (marker) clusters.zoomToShowLayer(marker, () => marker.openPopup());
      });
      map.fitBounds(vorm.getBounds(), { padding: [60, 60], maxZoom: 17 });
    } else if (vorm && alsVorm(d)) {
      if (!vorm.isPopupOpen()) vorm.openPopup(vorm.getBounds().getCenter());
    } else if (marker) {
      if (vanLijst) clusters.zoomToShowLayer(marker, () => marker.openPopup()); else marker.openPopup();
    }
  }
  let actiefId = null;
  function markeerActief(kenmerk) {
    actiefId = kenmerk;
    markersById.forEach((m, id) => { const a = id === kenmerk; if (a !== !!m._actief) { m._actief = a; m.setIcon(divIcon(m.options.klasse, a)); } });
    vormenById.forEach((v, id) => { const a = id === kenmerk; if (a !== !!v._actief) { v._actief = a; stijlVorm(v, v.options.klasse, a); if (a) v.bringToFront(); } });
  }
  function sluitDetail() {
    $("detail").classList.remove("is-open");
    $("detail").innerHTML = "";
    $("list-view").classList.remove("is-hidden");
    markeerActief(null);
  }

  // ---------------------------------------------------------------- filters -
  function inModus(d) { return modus === "alle" || d.binnen_buffer_100m === true; }
  function zichtbaar(d) { return inModus(d) && visible.has(d.inschatting); }

  function itemButton(d) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "item";
    btn.innerHTML = '<div class="top">' + badge(d.inschatting) + (d.binnen_buffer_100m === true ? '<span class="buffer-tag">≤ ' + CFG.bufferMeters + " m</span>" : "") +
      '<span class="meta">' + escapeHtml(d.datum_nl) + " · " + escapeHtml(d.kenmerk) + "</span></div>" +
      '<div class="titel">' + escapeHtml(d.titel) + '</div><div class="loc">' + escapeHtml(d.locatie || d.bron || "") + "</div>";
    btn.addEventListener("click", () => toonDetail(d.kenmerk, true));
    return btn;
  }
  const sorteer = (a, b) => (b.relevantie_score - a.relevantie_score) || b.datum.localeCompare(a.datum) || a.kenmerk.localeCompare(b.kenmerk);

  // Kaartlagen: stip of vorm per melding, afhankelijk van filters en zoomniveau.
  function renderKaart() {
    const stippen = [];
    markersById.forEach(m => { const d = m.options.rec; if (zichtbaar(d) && !alsVorm(d)) stippen.push(m); });
    clusters.clearLayers();
    clusters.addLayers(stippen);
    vormGroep.clearLayers();
    vormenById.forEach(v => { const d = v.options.rec; if (zichtbaar(d) && alsVorm(d)) vormGroep.addLayer(v); });
  }
  map.on("zoomend", renderKaart);

  function render() {
    renderKaart();
    const mShow = data.filter(d => d.heeft_coordinaat && zichtbaar(d)).sort(sorteer);
    const uShow = data.filter(d => !d.heeft_coordinaat && zichtbaar(d)).sort(sorteer);
    $("mapped-title").textContent = "Op de kaart (" + mShow.length + ")";
    $("unlocated-title").textContent = "Zonder coördinaat (" + uShow.length + ")";
    const ml = $("mapped-list"), ul = $("unlocated-list");
    ml.innerHTML = ""; ul.innerHTML = "";
    if (!mShow.length) ml.innerHTML = '<p class="empty">Geen meldingen in deze weergave.</p>'; else mShow.forEach(d => ml.appendChild(itemButton(d)));
    if (!uShow.length) ul.innerHTML = '<p class="empty">Geen meldingen zonder coördinaat.</p>'; else uShow.forEach(d => ul.appendChild(itemButton(d)));
    document.querySelectorAll(".filter-btn").forEach(btn => {
      const k = btn.dataset.klasse;
      btn.querySelector(".n").textContent = "(" + data.filter(d => d.inschatting === k && inModus(d)).length + ")";
    });
    $("btn-buffer").setAttribute("aria-pressed", modus === "buffer" ? "true" : "false");
    $("btn-alle").setAttribute("aria-pressed", modus === "alle" ? "true" : "false");
  }

  function bouwFilters() {
    const row = $("filter-row");
    ORDE.forEach(k => {
      const btn = document.createElement("button");
      btn.type = "button"; btn.className = "filter-btn"; btn.dataset.klasse = k; btn.setAttribute("aria-pressed", "true");
      btn.innerHTML = '<span class="dot"></span>' + escapeHtml(k) + ' <span class="n"></span>';
      btn.addEventListener("click", () => {
        if (visible.has(k)) visible.delete(k); else visible.add(k);
        btn.setAttribute("aria-pressed", visible.has(k) ? "true" : "false");
        render();
      });
      row.appendChild(btn);
    });
    $("btn-buffer").addEventListener("click", () => { if (bufferBeschikbaar) { modus = "buffer"; sluitDetail(); render(); } });
    $("btn-alle").addEventListener("click", () => { modus = "alle"; sluitDetail(); render(); });
  }

  // ---------------------------------------------------------------- start ---
  bouwFilters();
  laad().then(({ rows, bron }) => {
    data = rows.map(normaliseer);
    data.filter(d => d.heeft_coordinaat).forEach(d => {
      const m = L.marker([d.lat, d.lon], { icon: divIcon(d.inschatting, false), title: d.kenmerk + " — " + d.titel, riseOnHover: true, klasse: d.inschatting, relevantie_score: d.relevantie_score, rec: d });
      m.bindPopup(popupHtml(d), { maxWidth: 340, autoPanPadding: [40, 40] });
      m.on("click", () => toonDetail(d.kenmerk, false));
      markersById.set(d.kenmerk, m);
      if (d.vorm && VORM_KLASSEN.has(d.inschatting)) {
        try {
          const v = L.geoJSON(d.vorm, { pane: "vormPane", renderer: vormRenderer, klasse: d.inschatting, rec: d });
          stijlVorm(v, d.inschatting, false);
          v.bindPopup(popupHtml(d), { maxWidth: 340, autoPanPadding: [40, 40] });
          v.on("click", () => toonDetail(d.kenmerk, false));
          v.bindTooltip(escapeHtml(d.titel), { sticky: true, direction: "top", opacity: 0.9 });
          vormenById.set(d.kenmerk, v);
        } catch (e) { /* ongeldige vorm: stip blijft */ }
      }
    });
    const nBuffer = data.filter(d => d.binnen_buffer_100m === true).length;
    const allesNull = data.every(d => d.binnen_buffer_100m == null);
    bufferBeschikbaar = nBuffer > 0;
    $("btn-buffer").disabled = !bufferBeschikbaar;
    modus = bufferBeschikbaar ? "buffer" : "alle";
    const laatst = data.reduce((m, d) => (d.last_seen && d.last_seen > m ? d.last_seen : m), "");
    $("header-counts").textContent = data.length + " opgeslagen · " + nBuffer + " binnen " + CFG.bufferMeters + " m" + (laatst ? " · laatst bijgewerkt " + nlDatum(laatst) : "");
    if (!data.length) setStatus("Nog geen bekendmakingen binnen " + CFG.bufferMeters + " m van het net opgeslagen. De dagelijkse scan vult dit aan.", "warn");
    else if (allesNull) setStatus("De bufferberekening is nog niet uitgevoerd; alle opgeslagen meldingen worden getoond.", "warn");
    else setStatus("Standaard zie je meldingen binnen " + CFG.bufferMeters + " m van het Stedin-hoogspanningsnet." + (bron === "geojson" ? " (Uit de dagelijkse GeoJSON; live API niet bereikbaar.)" : ""));
    render();
    const pts = data.filter(d => d.heeft_coordinaat && inModus(d)).map(d => [d.lat, d.lon]);
    if (pts.length) map.fitBounds(L.latLngBounds(pts), { padding: [28, 28], maxZoom: 14 });
    window.MONITOR.data = data;
    klaarResolve(data);
  }).catch(err => {
    setStatus("Gegevens konden niet worden geladen (" + err.message + ").", "err");
    $("header-counts").textContent = "";
    klaarResolve([]);
  });

  // ---------------------------------------------------------------- tabbladen (hash-routing) ---
  function toonOpKaart(kenmerk) {
    const d = data.find(x => x.kenmerk === kenmerk);
    if (!d) return;
    // Zorg dat de melding niet door een filter verborgen is.
    if (!zichtbaar(d)) {
      visible.add(d.inschatting);
      document.querySelectorAll(".filter-btn").forEach(b => b.setAttribute("aria-pressed", visible.has(b.dataset.klasse) ? "true" : "false"));
      if (!inModus(d)) modus = "alle";
      render();
    }
    toonDetail(kenmerk, true);
  }
  window.MONITOR.toonOpKaart = toonOpKaart;

  function toonView(v) {
    document.body.dataset.view = v;
    $("tab-kaart").setAttribute("aria-selected", v === "kaart" ? "true" : "false");
    $("tab-lijst").setAttribute("aria-selected", v === "lijst" ? "true" : "false");
    if (v === "kaart") setTimeout(() => map.invalidateSize(), 0);
    document.dispatchEvent(new CustomEvent("monitor:view", { detail: v }));
  }
  function route() {
    const h = location.hash || "";
    if (/access_token=|error_description=|[#&]error=/.test(h)) return;   // Supabase-login verwerkt dit zelf
    if (h.startsWith("#lijst")) { toonView("lijst"); return; }
    toonView("kaart");
    const m = h.match(/^#kaart\/(.+)$/);
    if (m) {
      const kenmerk = decodeURIComponent(m[1]);
      window.MONITOR.klaar.then(() => {
        setTimeout(() => { map.invalidateSize(); toonOpKaart(kenmerk); }, 30);
        history.replaceState(null, "", "#kaart");
      });
    }
  }
  window.addEventListener("hashchange", route);
  route();
})();
