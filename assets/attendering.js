/* Attenderingsmail (TEST) — conceptmail voor Outlook (.eml, X-Unsent) namens een fictieve
 * "Leidingendesk Stedin (test)". De site verstuurt zelf niets.
 * Bronnen: config/attendering_bronnen.md. Contact bevoegd gezag: config/bevoegd_gezag_contact.json. */
(function () {
  "use strict";
  const AFZENDER = { naam: "Leidingendesk Stedin (test)", email: "leidingendesk@example.nl" }; // fictief testadres
  const CID = "kaart-attendering@bekendmakingen-monitor";
  const BRT = "https://service.pdok.nl/brt/achtergrondkaart/wmts/v2_0/standaard/EPSG:3857/{z}/{x}/{y}.png";
  const LINKS = {
    hsVoorschriften: "https://www.stedin.net/-/media/project/online/files/zakelijk/branches/veiligheidsvoorschriften-ondergrondse-hoogspanningsverbindingen.pdf",
    uniform: "https://www.stedin.net/-/media/project/online/files/aansluiting/uniforme-aanwijzingen-werken-nabij-kl.pdf",
    klicStedin: "https://www.stedin.net/zakelijk/techniek/klicinformatie",
    richtlijnen: "https://www.stedin.net/zakelijk/techniek/richtlijnen-wibon-crow-500",
    klicMelding: "https://www.kadaster.nl/zakelijk/producten/graafwerk/klic-melding",
    orientatie: "https://www.kadaster.nl/zakelijk/producten/graafwerk/orientatieverzoek",
    crow500: "https://www.kabelenleidingoverleg.nl/de-richtlijn-crow-500/"
  };
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const cache = {};
  const haalJson = url => (cache[url] = cache[url] || fetch(url).then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }));

  // ------------------------------------------------------------ publicatietekst
  function repoUrl(kenmerk) {
    const m = /^([a-z]+)-(\d{4})-/.exec(kenmerk || "");
    return m ? "https://repository.overheid.nl/frbr/officielepublicaties/" + m[1] + "/" + m[2] + "/" + kenmerk + "/1/xml/" + kenmerk + ".xml" : null;
  }
  async function publicatieTekst(kenmerk) {
    const u = repoUrl(kenmerk);
    if (!u) return "";
    if (!cache["t:" + kenmerk]) cache["t:" + kenmerk] = fetch(u).then(r => r.ok ? r.text() : "").then(x => {
      const t = x.replace(/<meta[\s\S]*?<\/meta>/g, " ").replace(/<[^>]+>/g, " ");
      const ta = document.createElement("textarea"); ta.innerHTML = t; return ta.value.replace(/\s+/g, " ").trim();
    }).catch(() => "");
    return cache["t:" + kenmerk];
  }
  function zaakNummer(t) {
    const pats = [
      /zaaknummer[:\s]+([A-Z0-9][A-Z0-9./-]*\d[A-Z0-9./-]*)/i,
      /(?:ons\s+)?kenmerk[:\s]+([A-Z0-9][A-Z0-9./-]*\d[A-Z0-9./-]*)/i,
      /\b(Z-PU-\d{4}-\d+|Z-\d{2}-\d{4,}|RWSZ\d{4}-\d+|VTH\d{4}-\d+|OLO\d{5,})\b/,
      /dso[- ]?verzoek(?:nummer)?[:\s]+(\d{6,})/i
    ];
    for (const p of pats) { const m = p.exec(t || ""); if (m) return m[1].replace(/[.,;:)]+$/, ""); }
    return "";
  }
  function mailsUitTekst(t) {
    const set = new Set();
    (String(t || "").match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g) || [])
      .forEach(m => { const e = m.replace(/\.+$/, "").toLowerCase(); if (!/no-?reply|example\./.test(e)) set.add(e); });
    const score = e => (/vergunning|omgeving|loket|vth|wabo|post|info|servicebureau/.test(e) ? 0 : 1);
    return Array.from(set).sort((a, b) => score(a) - score(b));
  }
  function behandelaar(t) {
    const m = /((?:Omgevingsdienst|Regionale Uitvoeringsdienst|DCMR)[A-Za-zÀ-ÿ' -]{0,60}?)(?:\s*\([A-Z]{2,}\))?\s+namens/i.exec(t || "");
    return m ? m[1].trim() : "";
  }
  function status(t) {
    const s = (t || "").toLowerCase();
    if (/verleend|besluit genomen|heeft besloten|toestemming verleend/.test(s)) return "verleend";
    if (/aanvraag|ontvangen|ingediend|kennisgeving melding|melding/.test(s)) return "aanvraag";
    return "";
  }

  // ------------------------------------------------------------ bevoegd gezag
  function gezagType(d) {
    const b = d.bron || "";
    if (/^Gemeenteblad/.test(b)) return "gemeente";
    if (/^Provinciaal blad/.test(b)) return "provincie";
    if (/^Waterschapsblad/.test(b)) return "waterschap";
    return "rijk";
  }
  async function bevoegdGezag(d) {
    let lijst = {};
    try { lijst = (await haalJson("config/bevoegd_gezag_contact.json")).organisaties || {}; } catch (e) { /* leeg */ }
    const typ = gezagType(d);
    const uit = (d.uitgever || "").split(";")[0].trim();
    const k = lijst[uit] && lijst[uit].type === typ ? lijst[uit] : (lijst[uit] || null);
    const naamGem = uit === "'s-Gravenhage" ? "'s-Gravenhage" : uit;
    const fallbackAanhef = typ === "gemeente" ? "Geacht college van burgemeester en wethouders van " + naamGem
      : typ === "provincie" ? "Geacht college van Gedeputeerde Staten van " + uit
      : typ === "waterschap" ? "Geacht dagelijks bestuur van " + uit : "Geachte heer/mevrouw";
    return {
      type: typ, uitgever: uit,
      organisatie: (k && k.organisatie) || (typ === "gemeente" ? "Gemeente " + uit : typ === "provincie" ? "Provincie " + uit : uit),
      aanhef: (k && k.aanhef) || fallbackAanhef,
      email: (k && k.email) || "", bron: (k && k.bron) || "", contactformulier: (k && k.contactformulier) || ""
    };
  }

  // ------------------------------------------------------------ geometrie / afstand
  const R = 6378137;
  const merc = (lon, lat) => [R * lon * Math.PI / 180, R * Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360))];
  function lijnenVan(g) {
    if (!g) return [];
    if (g.type === "LineString") return [g.coordinates];
    if (g.type === "MultiLineString" || g.type === "Polygon") return g.coordinates;
    if (g.type === "MultiPolygon") return g.coordinates.flat();
    if (g.type === "GeometryCollection") return g.geometries.flatMap(lijnenVan);
    return [];
  }
  function polygonenVan(g) {
    if (!g) return [];
    if (g.type === "Polygon") return [g.coordinates];
    if (g.type === "MultiPolygon") return g.coordinates;
    if (g.type === "GeometryCollection") return g.geometries.flatMap(polygonenVan);
    return [];
  }
  function puntSeg(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
    let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  }
  function inRing(p, ring) {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const a = ring[i], b = ring[j];
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  }
  /** Echte kortste afstand (m) van de meldinggeometrie tot het Stedin-net + naam van die verbinding. */
  async function afstandTotNet(d) {
    let net;
    try { net = await haalJson("data/hoogspanning.geojson"); } catch (e) { return null; }
    const lat0 = d.lat;
    const k = Math.cos(lat0 * Math.PI / 180); // mercator-meters -> echte meters
    const P = c => { const m = merc(c[0], c[1]); return [m[0] * k, m[1] * k]; };
    const vorm = d.vorm;
    const vLijnen = vorm ? lijnenVan(vorm).map(l => l.map(P)) : [[P([d.lon, d.lat])]];
    const vPolys = vorm ? polygonenVan(vorm).map(p => p.map(r => r.map(P))) : [];
    const pts = vLijnen.flat();
    const bb = pts.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);
    const M = 2000;
    let best = { m: Infinity, naam: "" };
    net.features.forEach(f => {
      lijnenVan(f.geometry).forEach(lijn => {
        const L = lijn.map(P);
        if (!L.some(p => p[0] > bb[0] - M && p[0] < bb[2] + M && p[1] > bb[1] - M && p[1] < bb[3] + M)) return;
        let m = Infinity;
        for (let i = 1; i < L.length; i++) pts.forEach(p => { m = Math.min(m, puntSeg(p, L[i - 1], L[i])); });
        vLijnen.forEach(vl => { for (let i = 1; i < vl.length; i++) L.forEach(p => { m = Math.min(m, puntSeg(p, vl[i - 1], vl[i])); }); });
        if (vPolys.some(poly => L.some(p => inRing(p, poly[0]) && !poly.slice(1).some(h => inRing(p, h))))) m = 0;
        if (m < best.m) best = { m: m, naam: (f.properties && f.properties.naam) || "" };
      });
    });
    return isFinite(best.m) ? best : null;
  }

  // ------------------------------------------------------------ kaartbeeld (canvas)
  function laadTegel(url) {
    return new Promise(res => { const im = new Image(); im.crossOrigin = "anonymous"; im.onload = () => res(im); im.onerror = () => res(null); im.src = url; });
  }
  async function kaartPng(d, W, H) {
    W = W || 900; H = H || 560;
    let net = null, zone = null;
    try { [net, zone] = await Promise.all([haalJson("data/hoogspanning.geojson"), haalJson("data/zone_100m.geojson")]); } catch (e) { /* zonder net */ }
    const g = d.vorm || { type: "Point", coordinates: [d.lon, d.lat] };
    const pts = (g.type === "Point" ? [g.coordinates] : lijnenVan(g).flat()).map(c => merc(c[0], c[1]));
    const bb = pts.reduce((b, p) => [Math.min(b[0], p[0]), Math.min(b[1], p[1]), Math.max(b[2], p[0]), Math.max(b[3], p[1])], [Infinity, Infinity, -Infinity, -Infinity]);
    const k = Math.cos(d.lat * Math.PI / 180);
    const marge = 160 / k; // ~160 m rondom
    const bw = bb[2] - bb[0] + 2 * marge, bh = bb[3] - bb[1] + 2 * marge;
    let z = 18;
    const resZ = z => 2 * Math.PI * R / (256 * Math.pow(2, z));
    while (z > 12 && (bw / resZ(z) > W * 0.9 || bh / resZ(z) > H * 0.85)) z--;
    const res = resZ(z);
    const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2;
    const x0 = cx - W / 2 * res, y1 = cy + H / 2 * res; // linksboven in mercator
    const toPx = c => { const m = merc(c[0], c[1]); return [(m[0] - x0) / res, (y1 - m[1]) / res]; };
    const cv = document.createElement("canvas"); cv.width = W; cv.height = H;
    const ctx = cv.getContext("2d");
    ctx.fillStyle = "#eef0f2"; ctx.fillRect(0, 0, W, H);
    // tegels
    const O = Math.PI * R, T = 2 * O / Math.pow(2, z);
    const tx0 = Math.floor((x0 + O) / T), tx1 = Math.floor((x0 + W * res + O) / T);
    const ty0 = Math.floor((O - y1) / T), ty1 = Math.floor((O - (y1 - H * res)) / T);
    const jobs = [];
    for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) {
      jobs.push(laadTegel(BRT.replace("{z}", z).replace("{x}", tx).replace("{y}", ty)).then(im => {
        if (im) ctx.drawImage(im, (tx * T - O - x0) / res, (O - ty * T - y1) / res * -1, T / res + 0.5, T / res + 0.5);
      }));
    }
    await Promise.all(jobs);
    const pad = (ring, close) => { ring.forEach((c, i) => { const p = toPx(c); i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); }); if (close) ctx.closePath(); };
    const zicht = c => { const p = toPx(c); return p[0] > -W && p[0] < 2 * W && p[1] > -H && p[1] < 2 * H; };
    // zone
    if (zone) {
      ctx.fillStyle = "rgba(166,217,106,0.35)"; ctx.strokeStyle = "rgba(102,189,99,0.8)"; ctx.lineWidth = 1;
      zone.features.forEach(f => polygonenVan(f.geometry).forEach(poly => {
        if (!poly[0].some(zicht)) return;
        ctx.beginPath(); poly.forEach(r => pad(r, true)); ctx.fill("evenodd"); ctx.stroke();
      }));
    }
    // net
    if (net) {
      const lijnen = []; net.features.forEach(f => lijnenVan(f.geometry).forEach(l => { if (l.some(zicht)) lijnen.push(l); }));
      ctx.lineCap = ctx.lineJoin = "round";
      [["#ffffff", 7], ["#1a9641", 3.2]].forEach(([kl, w]) => { ctx.strokeStyle = kl; ctx.lineWidth = w; lijnen.forEach(l => { ctx.beginPath(); pad(l); ctx.stroke(); }); });
    }
    // melding in rood
    ctx.strokeStyle = "#d50000"; ctx.fillStyle = "rgba(213,0,0,0.25)"; ctx.lineWidth = 3;
    if (g.type === "Point") {
      const p = toPx(g.coordinates);
      ctx.beginPath(); ctx.arc(p[0], p[1], 10, 0, 2 * Math.PI); ctx.fillStyle = "rgba(213,0,0,0.35)"; ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(p[0], p[1], 3.5, 0, 2 * Math.PI); ctx.fillStyle = "#d50000"; ctx.fill();
    } else {
      polygonenVan(g).forEach(poly => { ctx.beginPath(); poly.forEach(r => pad(r, true)); ctx.fill("evenodd"); ctx.stroke(); });
      if (!polygonenVan(g).length) lijnenVan(g).forEach(l => { ctx.beginPath(); pad(l); ctx.stroke(); });
    }
    // schaalbalk
    const mpp = res * k;
    const nice = [10, 20, 25, 50, 100, 200, 250, 500, 1000];
    const len = nice.reduce((b, n) => (n / mpp <= 160 ? n : b), 10);
    const lp = len / mpp;
    ctx.fillStyle = "rgba(255,255,255,0.85)"; ctx.fillRect(12, H - 44, lp + 26, 32);
    ctx.strokeStyle = "#222"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(22, H - 22); ctx.lineTo(22, H - 18); ctx.lineTo(22 + lp, H - 18); ctx.lineTo(22 + lp, H - 22); ctx.stroke();
    ctx.fillStyle = "#222"; ctx.font = "12px Arial, sans-serif"; ctx.fillText(len + " m", 22, H - 26);
    // legenda
    const lg = [["vlak", "rgba(213,0,0,0.3)", "#d50000", "Locatie bekendmaking"], ["lijn", null, "#1a9641", "Hoogspanningsverbinding Stedin"], ["vlak", "rgba(166,217,106,0.5)", "#66bd63", "Zone 100 m"]];
    ctx.fillStyle = "rgba(255,255,255,0.9)"; ctx.fillRect(W - 238, 10, 228, 22 + lg.length * 20);
    ctx.fillStyle = "#222"; ctx.font = "bold 12px Arial, sans-serif"; ctx.fillText("Legenda", W - 228, 26);
    ctx.font = "12px Arial, sans-serif";
    lg.forEach((r, i) => {
      const y = 36 + i * 20;
      if (r[0] === "vlak") { ctx.fillStyle = r[1]; ctx.fillRect(W - 228, y, 18, 12); ctx.strokeStyle = r[2]; ctx.lineWidth = 2; ctx.strokeRect(W - 228, y, 18, 12); }
      else { ctx.strokeStyle = "#fff"; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(W - 228, y + 6); ctx.lineTo(W - 210, y + 6); ctx.stroke(); ctx.strokeStyle = r[2]; ctx.lineWidth = 3; ctx.stroke(); }
      ctx.fillStyle = "#222"; ctx.fillText(r[3], W - 202, y + 11);
    });
    // attributie
    const at = "Achtergrond: BRT-Achtergrondkaart © Kadaster / PDOK (CC BY 4.0) · Net: Stedin · Indicatief, geen KLIC-informatie";
    ctx.font = "11px Arial, sans-serif"; const aw = ctx.measureText(at).width + 12;
    ctx.fillStyle = "rgba(255,255,255,0.85)"; ctx.fillRect(W - aw, H - 18, aw, 18);
    ctx.fillStyle = "#333"; ctx.fillText(at, W - aw + 6, H - 5);
    ctx.strokeStyle = "#999"; ctx.lineWidth = 1; ctx.strokeRect(0.5, 0.5, W - 1, H - 1);
    return cv.toDataURL("image/png");
  }

  // ------------------------------------------------------------ tekstblokken
  const BLOKKEN = [
    { id: "graven", titel: "Graafwerk, kabels en leidingen",
      re: /graaf|graven|kabel|leiding|riool|riolering|sleuf|glasvezel|middenspanning|laagspanning|huisaansluiting|drainage|bemaling/,
      p: ["Graafwerkzaamheden binnen het risicogebied van een kabel (volgens CROW 500: 1,00 m aan weerszijden van en 0,50 m boven de gelokaliseerde kabel; zolang niet gelokaliseerd: het gehele graafprofiel) mogen niet zonder meer worden uitgevoerd. Stel de juiste ligging en diepte van de hoogspanningskabels vooraf vast door met de hand proefsleuven te graven; de werkelijke ligging kan afwijken van de KLIC-tekening.",
          "Bij het aanleggen van kabels en leidingen die parallel lopen aan de hoogspanningsverbinding kan Stedin aanvullende eisen stellen aan plaats en afmetingen; dit wordt in vooroverleg vastgelegd in de toestemming. Metalen pijpleidingen dienen deugdelijk geaard te zijn (NEN 1010)."] },
    { id: "bouw", titel: "Bouwen, funderingen, heien en damwanden",
      re: /bouw|fundering|heien|heipa|damwand|palen|beschoeiing|aanbouw|uitbreiding|onderstation|transformator|mast|kelder|opstal|overkapping/,
      p: ["Het oprichten of uitbreiden van bouwwerken binnen de belaste strook is alleen toegestaan na toestemming van Stedin; in de toestemming geven wij de toegestane afstand tot de kabels aan. Metalen delen van bouwwerken in de belaste strook moeten deugdelijk geaard zijn.",
          "Het indrijven van voorwerpen in de grond (damwanden, (hei)palen, boorpalen, beschoeiing, masten, hekwerken) is een gevaarlijke activiteit. Dit mag pas wanneer de ligging van de kabels in kaart is gebracht en de KLIC-tekening op de werklocatie aanwezig is. Wij adviseren vooraf grondmechanisch onderzoek uit te voeren om te bepalen of beschermende maatregelen nodig zijn."] },
    { id: "boren", titel: "Boringen (HDD) en persingen",
      re: /boring|boren|hdd|gestuurde|persing|boorpa|sondering/,
      p: ["Boringen nabij de hoogspanningsverbinding gelden als gevaarlijke activiteit en zijn alleen toegestaan na toestemming van Stedin. Houd zonder overleg minimaal 2 meter afstand tot de kabels. Detailtekeningen van bestaande gestuurde boringen en zinkers worden, voor zover bij Stedin aanwezig, als bijlage bij de KLIC-levering meegestuurd."] },
    { id: "groen", titel: "Bomen kappen en beplanting",
      re: /\bkap\b|kappen|kapvergunning|bomen|boom|beplanting|planten|herplant|houtopstand|groenvoorziening/,
      p: ["Het planten van diepwortelende beplanting of bomen nabij de hoogspanningsverbinding is een gevaarlijke activiteit: wortels kunnen de kabels beschadigen. Neem bij (her)beplanting vooraf contact op met Stedin; in de toestemming kan bijvoorbeeld het gebruik van wortelkerend doek worden voorgeschreven. Ook bij het verwijderen van stobben en wortels geldt dat de ligging van de kabels eerst moet zijn vastgesteld."] },
    { id: "sloop", titel: "Sloop",
      re: /sloop|slopen|sloopmelding|asbest/,
      p: ["Bij sloopwerkzaamheden worden vaak zware machines en containers ingezet en wordt de bodem geroerd (funderingen, verhardingen). Plaats zware hulpwerktuigen en voertuigen niet op het kabelbed en rijd er niet overheen zonder bescherming van de ondergrond met rijplaten of draglineschotten. Voor het verwijderen van aansluitingen geldt het sloop- en verwijderingsprotocol van Stedin."] },
    { id: "grond", titel: "Ophogen, ontgraven en grondverzet",
      re: /ophog|grondverzet|ontgrav|egalis|maaiveld|depot|opslag|dempen|demping|watergang|sloot|dijk|kade|grondwater|wateractiviteit|baggeren/,
      p: ["De gronddekking op de kabels mag zonder toestemming van Stedin niet worden gewijzigd, ook niet tijdelijk. Ophogen, ontgraven en het opslaan van grond of materialen op het kabeltracé zijn gevaarlijke activiteiten. Stedin bepaalt of vóór, tijdens en na de werkzaamheden controlemetingen aan de kabel nodig zijn.",
          "Wijzigingen van het grondwaterniveau en het aanleggen van watergangen dienen vooraf met Stedin te worden besproken, zodat de invloed op de ligging van de kabel kan worden beoordeeld."] },
    { id: "evenement", titel: "Evenementen en tijdelijke activiteiten",
      re: /evenement|festival|kermis|markt|tijdelijk|tent|podium|standplaats|circus/,
      p: ["Voor een evenement binnen of vlakbij de belaste strook is altijd toestemming van Stedin nodig, ook als er een vergunning van de gemeente is. Brandgevaarlijke, brandbare of explosieve materialen (zoals hooibalen) mogen niet in de belaste strook worden opgeslagen. Zware voertuigen en hulpwerktuigen mogen niet op het kabelbed worden geplaatst; ook het in de grond slaan van haringen, masten of hekwerken vraagt om vooraf vastgestelde ligging van de kabels."] },
    { id: "infra", titel: "Weg- en infrawerken",
      re: /\bweg\b|wegen|rijksweg|provinciale weg|\bn\d{2,3}\b|\ba\d{1,2}\b|rotonde|fietspad|verharding|asfalt|herinrichting|kruising|spoor|tram|brug|viaduct|parkeer|lichtmast|bushalte|beperkingengebied/,
      p: ["Het aanbrengen van een gesloten verharding en het plaatsen van lichtmasten, bewegwijzering, reclameborden of ander straatmeubilair binnen de belaste strook zijn gevaarlijke activiteiten en vragen toestemming van Stedin. Bescherm het kabelbed tegen zwaar materieel met rijplaten of draglineschotten.",
          "Bij ingrijpende werkzaamheden in de openbare ruimte die invloed kunnen hebben op de energie-infrastructuur vragen wij u tijdig contact op te nemen. Houd rekening met een doorlooptijd van minimaal 4 weken voor het vrijschakelen en minimaal 26 weken voor aanpassingen aan de energie-infrastructuur."] }
  ];
  function kiesBlokken(s) { const t = s.toLowerCase(); return BLOKKEN.filter(b => b.re.test(t)); }

  function m(n) { return n == null ? null : (n < 1 ? 0 : Math.round(n)); }

  /** Bouw alle onderdelen van de mail. */
  async function bouw(kenmerk) {
    const d = (window.MONITOR.data || []).find(x => x.kenmerk === kenmerk);
    if (!d) throw new Error("Melding niet gevonden");
    const [tekst, gezag, afst] = await Promise.all([publicatieTekst(kenmerk), bevoegdGezag(d), d.heeft_coordinaat ? afstandTotNet(d) : null]);
    const zaak = zaakNummer(tekst);
    const tekstMails = mailsUitTekst(tekst);
    const namens = behandelaar(tekst);
    const st = status(tekst + " " + (d.titel || ""));
    const to = tekstMails[0] || gezag.email || "";
    const toBron = tekstMails[0] ? "uit de tekst van de bekendmaking" : gezag.email ? "algemeen adres uit het Register van Overheidsorganisaties" : "niet gevonden — zelf invullen";
    // Afstand: PostGIS-waarde uit de database (RD, exacte geometrie); anders de berekening in de browser.
    const afstand = d.afstand_tot_asset_m != null ? m(d.afstand_tot_asset_m) : afst ? m(afst.m) : null;
    const uitTitel = (/\b(?:te|tussen|ter hoogte van)\s+(.{4,})$/i.exec(d.titel || "") || [])[1] ||
      (/\s[-–]\s([^-–]{4,})$/.exec(d.titel || "") || [])[1];
    const locatie = (d.locatie && !/^Gebiedsmarkering$/i.test(d.locatie) && !/aanvraag|vergunning/i.test(d.locatie) ? d.locatie : "") || uitTitel || d.titel;
    const ref = zaak || kenmerk;
    const subject = "Attendering Stedin hoogspanningsverbinding – " + ref + " – " + locatie.slice(0, 90);
    // Alleen titel, toelichting en het begin van de tekst: de standaardtekst (bezwaar, beroep) zou anders alles laten matchen.
    let kern = tekst.slice(0, 1500);
    const bp = kern.search(/Waarom publiceert|Bezwaar|Zienswijze|Ter inzage|Inzage|Rechtsbescherming|Wat kunt u|Beroep instellen|Reageren\?/i);
    if (bp > 80) kern = kern.slice(0, bp);
    const blokken = kiesBlokken([d.titel, d.toelichting, kern].join(" "));
    const stedinZelf = /Stedin/i.test(tekst);
    const png = d.heeft_coordinaat ? await kaartPng(d) : null;
    return { d, tekst, stedinZelf, gezag, afst, afstand, zaak, tekstMails, namens, st, to, toBron, locatie, subject, blokken, png };
  }

  function mailHtml(x, imgSrc) {
    const d = x.d, u = /^https:\/\//.test(d.url || "") ? d.url : "";
    const P = s => '<p style="margin:0 0 10px">' + s + "</p>";
    const H = s => '<p style="margin:16px 0 6px;font-weight:bold;color:#00a0a0">' + esc(s) + "</p>";
    const L = (txt, url) => '<a href="' + esc(url) + '">' + esc(txt) + "</a>";
    const afstTxt = x.afstand == null ? "binnen 100 meter"
      : x.afstand === 0 ? "direct op of over het aangeduide werkgebied" : "op circa " + x.afstand + " meter";
    let h = '<div style="font-family:Arial,Helvetica,sans-serif;font-size:10.5pt;color:#222;line-height:1.45">';
    h += P(esc(x.gezag.aanhef) + ",");
    h += P("Stedin Netbeheer B.V. heeft kennisgenomen van onderstaande bekendmaking" + (x.namens ? " (behandeld door " + esc(x.namens) + " namens " + esc(x.gezag.organisatie) + ")" : "") + ":");
    h += '<table style="border-collapse:collapse;margin:0 0 12px;font-size:10pt">' +
      [["Bekendmaking", u ? L(d.kenmerk, u) : esc(d.kenmerk)], x.zaak ? ["Zaaknummer / kenmerk", esc(x.zaak)] : null,
       ["Datum", esc(d.datum_nl || d.datum || "")], ["Omschrijving", esc(d.titel)], ["Locatie", esc(x.locatie)],
       ["Bevoegd gezag", esc(x.gezag.organisatie)]].filter(Boolean)
        .map(r => '<tr><td style="padding:2px 12px 2px 0;vertical-align:top;color:#555;white-space:nowrap">' + r[0] + '</td><td style="padding:2px 0">' + r[1] + "</td></tr>").join("") + "</table>";
    h += P("Uit onze gegevens blijkt dat " + afstTxt + " van de in de bekendmaking aangeduide locatie een <b>ondergrondse hoogspanningsverbinding (25 kV of hoger) van Stedin</b> ligt" +
      (x.afst && x.afst.naam ? " (verbinding " + esc(x.afst.naam) + ")" : "") + ". De kaart hieronder is indicatief; voor de exacte ligging is uitsluitend de KLIC-informatie leidend.");
    if (imgSrc) h += '<p style="margin:0 0 12px"><img src="' + imgSrc + '" alt="Kaart: locatie bekendmaking (rood) en hoogspanningsverbinding Stedin (groen)" width="640" style="width:640px;max-width:100%;border:1px solid #ccc"></p>';
    h += P(x.st === "verleend" ? "Omdat de vergunning is verleend, kunnen de werkzaamheden op korte termijn starten. Wij vragen daarom nu uw aandacht voor het volgende."
      : "Graag zien wij onderstaande aandachtspunten meegenomen in de verdere behandeling van de aanvraag of melding.");
    h += H("Veiligheid");
    h += P("Beschadiging van een ondergrondse hoogspanningskabel kan levensgevaarlijk zijn: mensen en dieren kunnen worden geëlektrocuteerd. Daarnaast kan beschadiging leiden tot grootschalige stroomstoringen met grote maatschappelijke gevolgen. Komt een werktuig in aanraking met een spanningvoerende kabel, dan mag de bestuurder het voertuig niet verlaten en moet iedereen minimaal 25 meter afstand houden.");
    h += H("Voorwaarden en toestemming van Stedin");
    h += P("Voor de strook grond direct boven en aan weerszijden van de hoogspanningsverbinding (de belaste of belemmerde strook) gelden beperkingen. De breedte van deze strook hangt af van het spanningsniveau en de configuratie van de verbinding en varieert van 1 tot 10 meter; de precieze ligging volgt uit de KLIC-informatie.");
    h += '<ul style="margin:0 0 10px 18px;padding:0">' + [
      "Voor werkzaamheden in de buurt van de hoogspanningskabels is <b>altijd vooraf schriftelijke toestemming van Stedin</b> nodig. Vraag deze ruim voor aanvang aan, met tekeningen en plattegronden van de werkzaamheden. Stedin reageert binnen 20 werkdagen; een toestemming is in principe één jaar geldig en moet opnieuw worden aangevraagd als de werkzaamheden of maten wijzigen.",
      "Gevaarlijke activiteiten zijn onder meer: wijzigen van het maaiveld, aanbrengen van gesloten verharding, indrijven van damwanden of (hei)palen, opslag van grond of materialen, planten van diepwortelende beplanting, oprichten van bouwwerken, aanleggen van kabels, leidingen of watergangen, ontgraven met mechanische werktuigen en het plaatsen van zware voertuigen op het kabelbed.",
      "De gronddekking op de kabels mag zonder toestemming niet worden gewijzigd, ook niet tijdelijk. De toegankelijkheid van het tracé moet behouden blijven.",
      "De toestemming en de KLIC-informatie moeten op de werkplek aanwezig zijn; Stedin kan controles uitvoeren en werkzaamheden bij onveilige situaties (tijdelijk) stilleggen."
    ].map(s => '<li style="margin:0 0 4px">' + s + "</li>").join("") + "</ul>";
    if (x.blokken.length) {
      h += H("Specifiek voor deze werkzaamheden");
      x.blokken.forEach(b => { h += '<p style="margin:6px 0 4px"><i>' + esc(b.titel) + "</i></p>"; b.p.forEach(s => { h += P(esc(s)); }); });
    }
    h += H("KLIC-meldplicht");
    h += '<ul style="margin:0 0 10px 18px;padding:0">' + [
      "Wie (laat) graven met een machine is wettelijk verplicht (Wibon) vooraf een <b>KLIC-melding (graafmelding)</b> te doen bij het Kadaster, op zijn vroegst 20 en uiterlijk 3 werkdagen voor aanvang. De KLIC-informatie moet tijdens het graven op de graaflocatie aanwezig zijn.",
      "In de ontwerp- en voorbereidingsfase adviseren wij een <b>Oriëntatieverzoek</b> te doen, zodat de ligging van de hoogspanningsverbinding al in het ontwerp kan worden meegenomen. Op basis van een Oriëntatieverzoek mag niet worden gegraven.",
      "Bij hoogspanningskabels in het werkgebied dient altijd <b>3 tot 5 werkdagen vóór aanvang</b> contact te worden opgenomen met de KLIC-desk van Stedin (contactgegevens via de link hieronder).",
      "Werk volgens de richtlijn <b>CROW 500</b> “Schade voorkomen aan kabels en leidingen”, de landelijke “Uniforme aanwijzing werken nabij kabels en leidingen” en de veiligheidsvoorschriften van Stedin."
    ].map(s => '<li style="margin:0 0 4px">' + s + "</li>").join("") + "</ul>";
    h += H("Ons verzoek");
    h += P("<b>Wij verzoeken u, dan wel initiatiefnemer, zorgvuldig te handelen en de gangbare KLIC-procedure op te volgen.</b> Wij vragen u deze attendering door te geleiden naar de aanvrager/initiatiefnemer" +
      (x.gezag.type === "gemeente" || x.gezag.type === "provincie" ? " en, waar mogelijk, de aandachtspunten mee te nemen in de vergunningvoorschriften" : "") +
      ". Wilt u ons ook laten weten wie de initiatiefnemer of uitvoerder is, voor zover u die gegevens mag delen, zodat wij tijdig vooroverleg kunnen voeren?");
    h += H("Bij schade of gevaar");
    h += P("Bij (dreigende) schade aan een kabel: zet het werk direct stop, houd afstand en bel het storingsnummer van Stedin <b>0800 9009</b>. Bij gevaar voor personen eerst <b>112</b>.");
    h += H("Meer informatie");
    h += '<ul style="margin:0 0 10px 18px;padding:0">' + [
      ["Veiligheidsvoorschriften ondergrondse hoogspanningsverbindingen (Stedin)", LINKS.hsVoorschriften],
      ["Uniforme aanwijzing werken nabij kabels en leidingen", LINKS.uniform],
      ["Klicinformatie en contact KLIC-desk Stedin", LINKS.klicStedin],
      ["Richtlijnen, WIBON-adviesbladen en CROW 500 (Stedin)", LINKS.richtlijnen],
      ["KLIC-melding (Kadaster)", LINKS.klicMelding], ["Oriëntatieverzoek (Kadaster)", LINKS.orientatie],
      ["Richtlijn CROW 500 (Kabel en Leiding Overleg)", LINKS.crow500]
    ].map(r => '<li style="margin:0 0 2px">' + L(r[0], r[1]) + "</li>").join("") + "</ul>";
    h += P("Voor vragen over deze attendering kunt u reageren op dit bericht.");
    h += P("Met vriendelijke groet,<br><br><b>" + esc(AFZENDER.naam) + "</b><br>Stedin Netbeheer B.V.<br>" + esc(AFZENDER.email));
    h += "</div>";
    return h;
  }

  // ------------------------------------------------------------ .eml
  function b64utf8(s) { const b = new TextEncoder().encode(s); let bin = ""; for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(bin); }
  const wrap = s => s.replace(/.{1,76}/g, "$&\r\n");
  const hdr = s => /^[\x20-\x7e]*$/.test(s) ? s : "=?UTF-8?B?" + b64utf8(s) + "?=";
  function htmlNaarTekst(html) {
    const div = document.createElement("div");
    div.innerHTML = html.replace(/<img[^>]*>/g, "[kaart]").replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "$&\n\n").replace(/<\/(li|tr|div|table|ul)>/gi, "$&\n");
    div.querySelectorAll("tr").forEach(tr => { const td = tr.querySelector("td"); if (td) td.insertAdjacentText("beforeend", ": "); });
    div.querySelectorAll("li").forEach(li => { li.insertAdjacentText("afterbegin", "• "); });
    div.querySelectorAll("a").forEach(a => { if (a.textContent !== a.href) a.insertAdjacentText("beforeend", " <" + a.getAttribute("href") + ">"); });
    return div.textContent.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  }
  function maakEml(o) {
    const A = "=_alt_" + Math.random().toString(36).slice(2), Rb = "=_rel_" + Math.random().toString(36).slice(2);
    const html = "<!DOCTYPE html><html><head><meta charset=\"utf-8\"></head><body>" + o.html + "</body></html>";
    const L = [];
    L.push("X-Unsent: 1");
    L.push("From: " + hdr('"' + AFZENDER.naam + '"') + " <" + AFZENDER.email + ">");
    if (o.to) L.push("To: " + o.to);
    L.push("Subject: " + hdr(o.subject));
    L.push("Date: " + new Date().toUTCString().replace("GMT", "+0000"));
    L.push("MIME-Version: 1.0");
    L.push("X-Attendering-Test: concept, niet verzonden (Bekendmakingen Monitor)");
    L.push('Content-Type: multipart/alternative; boundary="' + A + '"', "");
    L.push("--" + A, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap(b64utf8(o.text)));
    L.push("--" + A);
    if (o.pngB64) {
      L.push('Content-Type: multipart/related; boundary="' + Rb + '"; type="text/html"', "");
      L.push("--" + Rb, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap(b64utf8(html)));
      L.push("--" + Rb, 'Content-Type: image/png; name="kaart.png"', "Content-Transfer-Encoding: base64", "Content-ID: <" + CID + ">",
        'Content-Disposition: inline; filename="kaart.png"', "", wrap(o.pngB64));
      L.push("--" + Rb + "--", "");
    } else {
      L.push("Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap(b64utf8(html)));
    }
    L.push("--" + A + "--", "");
    return L.join("\r\n");
  }
  function download(naam, inhoud, type) {
    const blob = inhoud instanceof Blob ? inhoud : new Blob([inhoud], { type: type });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = naam;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ------------------------------------------------------------ voorbeeldvenster
  let huidig = null;
  function venster() {
    let el = document.getElementById("att-modal");
    if (el) return el;
    el = document.createElement("div");
    el.id = "att-modal"; el.className = "att-modal"; el.hidden = true;
    el.innerHTML = '<div class="att-dialog" role="dialog" aria-modal="true" aria-labelledby="att-titel">' +
      '<div class="att-test">TEST — conceptmail namens een fictieve “Leidingendesk Stedin”. Deze site verstuurt niets: download het .eml-bestand en open het in Outlook.</div>' +
      '<div class="att-kop"><h2 id="att-titel">Attenderingsmail (concept)</h2><button type="button" class="att-sluit" aria-label="Sluiten">×</button></div>' +
      '<div class="att-body"><div class="att-status">Bezig met opstellen…</div>' +
      '<div class="att-velden" hidden>' +
      '<label>Van <input id="att-van" readonly></label>' +
      '<label>Aan <input id="att-aan" placeholder="adres bevoegd gezag (niet gevonden — zelf invullen)"></label><div class="att-hint" id="att-aan-bron"></div>' +
      '<label>Onderwerp <input id="att-onderwerp"></label>' +
      '<div class="att-hint" id="att-info"></div>' +
      '<div class="att-editor" id="att-editor" contenteditable="true" spellcheck="true"></div></div></div>' +
      '<div class="att-knoppen"><button type="button" class="att-primair" id="att-eml" disabled>Download .eml (Outlook)</button>' +
      '<button type="button" id="att-kopieer" disabled>Kopieer tekst</button>' +
      '<button type="button" id="att-png" disabled>Download kaart (PNG)</button>' +
      '<button type="button" id="att-mailto" disabled title="Zonder kaartafbeelding">Open in mailprogramma</button></div></div>';
    document.body.appendChild(el);
    const sluit = () => { el.hidden = true; };
    el.querySelector(".att-sluit").addEventListener("click", sluit);
    el.addEventListener("click", e => { if (e.target === el) sluit(); });
    document.addEventListener("keydown", e => { if (e.key === "Escape" && !el.hidden) sluit(); });
    el.querySelector("#att-eml").addEventListener("click", () => { const o = huidigeInhoud(); download("attendering-" + huidig.d.kenmerk + ".eml", maakEml(o), "message/rfc822"); });
    el.querySelector("#att-png").addEventListener("click", () => { if (huidig.png) fetch(huidig.png).then(r => r.blob()).then(b => download("kaart-" + huidig.d.kenmerk + ".png", b)); });
    el.querySelector("#att-kopieer").addEventListener("click", async e => {
      const o = huidigeInhoud(); const btn = e.currentTarget;
      try {
        if (window.ClipboardItem) await navigator.clipboard.write([new ClipboardItem({ "text/plain": new Blob([o.text], { type: "text/plain" }), "text/html": new Blob([o.htmlMetData], { type: "text/html" }) })]);
        else await navigator.clipboard.writeText(o.text);
        btn.textContent = "Gekopieerd ✓";
      } catch (err) { try { await navigator.clipboard.writeText(o.text); btn.textContent = "Gekopieerd ✓"; } catch (e2) { btn.textContent = "Kopiëren mislukt"; } }
      setTimeout(() => { btn.textContent = "Kopieer tekst"; }, 2000);
    });
    el.querySelector("#att-mailto").addEventListener("click", () => {
      const o = huidigeInhoud();
      const body = o.text.length > 1700 ? o.text.slice(0, 1700) + "\n\n[ingekort — gebruik het .eml-bestand voor de volledige tekst met kaart]" : o.text;
      location.href = "mailto:" + encodeURIComponent(o.to) + "?subject=" + encodeURIComponent(o.subject) + "&body=" + encodeURIComponent(body);
    });
    return el;
  }
  function huidigeInhoud() {
    const el = venster();
    const ed = el.querySelector("#att-editor");
    const htmlMetData = ed.innerHTML;
    const html = huidig.png ? htmlMetData.split(huidig.png).join("cid:" + CID) : htmlMetData;
    return { to: el.querySelector("#att-aan").value.trim(), subject: el.querySelector("#att-onderwerp").value.trim(),
      html: html, htmlMetData: htmlMetData, text: htmlNaarTekst(htmlMetData), pngB64: huidig.png ? huidig.png.split(",")[1] : null };
  }
  async function open(kenmerk) {
    const el = venster();
    el.hidden = false;
    el.querySelector(".att-status").hidden = false;
    el.querySelector(".att-status").textContent = "Bezig met opstellen (publicatietekst, contactgegevens, afstand en kaart)…";
    el.querySelector(".att-velden").hidden = true;
    el.querySelectorAll(".att-knoppen button").forEach(b => { b.disabled = true; });
    try {
      const x = await bouw(kenmerk);
      huidig = x;
      el.querySelector("#att-van").value = AFZENDER.naam + " <" + AFZENDER.email + ">";
      el.querySelector("#att-aan").value = x.to;
      el.querySelector("#att-aan-bron").innerHTML = "Adres: " + esc(x.toBron) +
        (x.gezag.bron ? ' · <a href="' + esc(x.gezag.bron) + '" target="_blank" rel="noopener">ROO: ' + esc(x.gezag.organisatie) + "</a>" : "") +
        (x.tekstMails.length > 1 || (x.tekstMails.length && x.gezag.email && x.gezag.email !== x.to) ? " · alternatief: " + esc([...x.tekstMails.slice(1), x.gezag.email].filter(e => e && e !== x.to).join(", ")) : "") +
        (!x.to && x.gezag.contactformulier ? ' · <a href="' + esc(x.gezag.contactformulier) + '" target="_blank" rel="noopener">contactformulier</a>' : "");
      el.querySelector("#att-onderwerp").value = x.subject;
      el.querySelector("#att-info").textContent = "Bevoegd gezag: " + x.gezag.organisatie + (x.namens ? " (behandelaar: " + x.namens + ")" : "") +
        " · afstand tot net: " + (x.afstand == null ? "onbekend" : x.afstand + " m") + " · blokken: " + (x.blokken.map(b => b.titel).join(", ") || "alleen vaste blokken") + ". U kunt de tekst hieronder aanpassen." +
        (x.stedinZelf ? " Let op: de bekendmaking noemt Stedin zelf (mogelijk is Stedin de aanvrager); controleer of een attendering nodig is." : "");
      el.querySelector("#att-editor").innerHTML = mailHtml(x, x.png);
      el.querySelector(".att-status").hidden = true;
      el.querySelector(".att-velden").hidden = false;
      el.querySelectorAll(".att-knoppen button").forEach(b => { b.disabled = false; });
      if (!x.png) el.querySelector("#att-png").disabled = true;
    } catch (e) {
      el.querySelector(".att-status").textContent = "Opstellen mislukt: " + e.message;
    }
  }
  // Knoppen in popup, detailpaneel en lijst: data-attender="<kenmerk>". Capture-fase, want Leaflet-popups stoppen click-propagatie.
  document.addEventListener("click", e => {
    const b = e.target.closest && e.target.closest("[data-attender]");
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    open(b.getAttribute("data-attender"));
  }, true);
  window.ATTENDERING = { open, bouw, mailHtml, maakEml, htmlNaarTekst, kaartPng, zaakNummer, mailsUitTekst, CID, AFZENDER, huidigeInhoud };
})();
