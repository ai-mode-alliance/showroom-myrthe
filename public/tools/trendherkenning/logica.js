/* Rekenwerk van de Trendherkenning: bestand lezen, trends herkennen, importlijst maken.
   Alles draait in de browser. Er gaat niets naar een server. */
(function (root) {
  "use strict";

  /* Hoe de velden in de PIM-export heten. De eerste naam die gevonden wordt, geldt. */
  var VELDEN = {
    id: ["NC_Id"],
    naam: ["Naam Ballegooyen Modes Nederlands", "Naam"],
    groep: ["Artikelgroep"],
    tekst: ["Omschrijving Ballegooyen Modes Nederlands", "Omschrijving"],
    foto: ["Afbeeldingen"],
    trend: ["Trend"],
    seizoen: ["Seizoenscode"]
  };
  var VERPLICHT = ["id", "naam", "tekst", "foto", "trend", "seizoen"];
  var LABELS = { id: "NC_Id", naam: "Naam", groep: "Artikelgroep", tekst: "Omschrijving", foto: "Afbeeldingen", trend: "Trend", seizoen: "Seizoenscode" };

  /* Welke woorden bij welke trend horen. Een woord telt ook als het ergens aan het begin van een woord staat:
     "ruit" vindt dus ook "ruitdessin". Trends die nog niet in de PIM staan, worden als nieuw voorgesteld. */
  var REGELS = [
    { trend: "Checks", woorden: ["ruit", "geruit", "check", "pied", "tartan", "vichy"] },
    { trend: "Party", woorden: ["glitter", "paillet", "feest", "party", "lurex"] },
    { trend: "Leather Look", woorden: ["leather", "leren", "lederlook", "imitatieleer", "coated"] },
    { trend: "Cozy Jacks", woorden: ["teddy", "fleece", "borg", "cozy"] },
    { trend: "Polkadots", woorden: ["stip", "polka", "dots"] },
    { trend: "Camouflage", woorden: ["camouflage", "camo"] },
    { trend: "Panterprint", woorden: ["panter", "luipaard", "leopard", "dierenprint", "animal"] },
    { trend: "Streepprint", woorden: ["streep", "strepen", "gestreept", "striped", "breton"] },
    { trend: "Bloemenprint", woorden: ["bloem", "floral", "flower"] }
  ];

  function parseCsv(tekst) {
    if (tekst.charCodeAt(0) === 0xFEFF) tekst = tekst.slice(1);
    var nl = tekst.indexOf("\n");
    var eerste = nl === -1 ? tekst : tekst.slice(0, nl);
    var sep = ";";
    var tellen = { ";": 0, ",": 0, "\t": 0 };
    for (var k = 0; k < eerste.length; k++) if (tellen[eerste[k]] !== undefined) tellen[eerste[k]]++;
    if (tellen[","] > tellen[sep]) sep = ",";
    if (tellen["\t"] > tellen[sep]) sep = "\t";
    var rijen = [], rij = [], veld = "", inq = false;
    for (var i = 0; i < tekst.length; i++) {
      var c = tekst[i];
      if (inq) {
        if (c === '"') { if (tekst[i + 1] === '"') { veld += '"'; i++; } else inq = false; }
        else veld += c;
      } else if (c === '"') inq = true;
      else if (c === sep) { rij.push(veld); veld = ""; }
      else if (c === "\n") { rij.push(veld); rijen.push(rij); rij = []; veld = ""; }
      else if (c !== "\r") veld += c;
    }
    if (veld !== "" || rij.length) { rij.push(veld); rijen.push(rij); }
    return rijen;
  }

  function platteTekst(html) {
    return String(html || "")
      .replace(/<[^>]*>/g, " ")
      .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/\s+/g, " ").trim();
  }

  function eersteFoto(s) {
    var delen = String(s || "").split(/[\s,;|]+/);
    for (var i = 0; i < delen.length; i++) {
      if (/^https:\/\//i.test(delen[i]) || /^voorbeeld\/[\w.\-]+$/.test(delen[i])) return delen[i];
    }
    return "";
  }

  function bouwArtikelen(rijen) {
    var kop = (rijen[0] || []).map(function (x) { return String(x).trim().toLowerCase(); });
    var kol = {}, ontbreekt = [];
    Object.keys(VELDEN).forEach(function (sleutel) {
      var gevonden = -1;
      VELDEN[sleutel].forEach(function (naam) { if (gevonden === -1) gevonden = kop.indexOf(naam.toLowerCase()); });
      kol[sleutel] = gevonden;
      if (gevonden === -1 && VERPLICHT.indexOf(sleutel) !== -1) ontbreekt.push(LABELS[sleutel]);
    });
    if (ontbreekt.length) return { artikelen: [], ontbreekt: ontbreekt, seizoenen: [], trends: [] };
    function pak(r, s) { return kol[s] === -1 ? "" : String(r[kol[s]] || "").trim(); }
    var artikelen = [], seizoenen = {}, trends = {};
    for (var i = 1; i < rijen.length; i++) {
      var r = rijen[i];
      if (!pak(r, "id")) continue;
      var a = {
        id: pak(r, "id"), naam: pak(r, "naam"), groep: pak(r, "groep"),
        tekst: platteTekst(pak(r, "tekst")), foto: eersteFoto(pak(r, "foto")),
        trend: pak(r, "trend"), seizoen: pak(r, "seizoen")
      };
      artikelen.push(a);
      if (a.seizoen) seizoenen[a.seizoen] = (seizoenen[a.seizoen] || 0) + 1;
      if (a.trend) trends[a.trend] = (trends[a.trend] || 0) + 1;
    }
    return { artikelen: artikelen, ontbreekt: [], seizoenen: Object.keys(seizoenen).sort(), trends: Object.keys(trends) };
  }

  function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
  function treffers(tekst, woorden) {
    var laag = tekst.toLowerCase(), gevonden = [];
    woorden.forEach(function (w) {
      if (new RegExp("(^|[^a-zà-ÿ])" + esc(w)).test(laag)) gevonden.push(w);
    });
    return gevonden;
  }

  /* Geeft de beste trend met zekerheid en reden, of trend = null als niets past. */
  function herken(artikel) {
    var scores = REGELS.map(function (regel) {
      var n = treffers(artikel.naam, regel.woorden), t = treffers(artikel.tekst, regel.woorden);
      var z = 0;
      if (n.length && t.length) z = 97;
      else if (n.length) z = 93;
      else if (t.length >= 2) z = 91;
      else if (t.length === 1) z = 78;
      return { trend: regel.trend, zeker: z, woorden: n.concat(t).filter(function (w, i, a) { return a.indexOf(w) === i; }) };
    }).filter(function (s) { return s.zeker > 0; }).sort(function (a, b) { return b.zeker - a.zeker; });
    if (!scores.length) return { trend: null, zeker: 0, reden: "Past bij geen enkele trend." };
    var best = scores[0], tweede = scores[1];
    if (tweede && tweede.zeker >= 75 && tweede.zeker >= best.zeker - 10) {
      return { trend: best.trend, zeker: 60, reden: "Twijfel tussen " + best.trend + " en " + tweede.trend + "." };
    }
    return { trend: best.trend, zeker: best.zeker, reden: "Herkend op tekst: " + best.woorden.join(", ") + "." };
  }

  /* Alleen artikelen van het gekozen seizoen en zonder trend krijgen een voorstel. */
  function groepeer(gelezen, seizoen, grens) {
    var perTrend = {}, zonder = 0, voorstel = 0, leeg = 0, bestaand = gelezen.trends.map(function (t) { return t.toLowerCase(); });
    gelezen.artikelen.forEach(function (a) {
      if (a.trend) return;
      if (seizoen && a.seizoen !== seizoen) return;
      zonder++;
      var h = herken(a);
      if (!h.trend) { leeg++; return; }
      var ok = h.zeker >= grens;
      if (ok) voorstel++; else leeg++;
      (perTrend[h.trend] = perTrend[h.trend] || []).push({ artikel: a, zeker: h.zeker, reden: h.reden, ok: ok });
    });
    var lijst = Object.keys(perTrend).map(function (naam) {
      var items = perTrend[naam].sort(function (x, y) { return y.zeker - x.zeker; });
      return { naam: naam, nieuw: bestaand.indexOf(naam.toLowerCase()) === -1, items: items };
    }).sort(function (a, b) {
      var an = a.items.filter(function (i) { return i.ok; }).length, bn = b.items.filter(function (i) { return i.ok; }).length;
      return bn - an;
    });
    return { trends: lijst, zonder: zonder, voorstel: voorstel, leeg: leeg };
  }

  /* De lijst voor de PIM: NC_Id en Trend, één trend per artikel. Puntkomma als scheidingsteken, zoals Excel in Nederland. */
  function veilig(w) {
    w = String(w);
    if (/^[=+\-@\t\r]/.test(w)) w = "'" + w;
    return /[;"\n\r]/.test(w) ? '"' + w.replace(/"/g, '""') + '"' : w;
  }
  function maakImport(regels) {
    var uit = ["NC_Id;Trend"];
    regels.forEach(function (r) { uit.push(veilig(r.id) + ";" + veilig(r.trend)); });
    return "﻿" + uit.join("\r\n") + "\r\n";
  }

  var api = { VELDEN: VELDEN, REGELS: REGELS, parseCsv: parseCsv, bouwArtikelen: bouwArtikelen, herken: herken, groepeer: groepeer, maakImport: maakImport, platteTekst: platteTekst };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Trendlogica = api;
})(typeof window !== "undefined" ? window : this);
