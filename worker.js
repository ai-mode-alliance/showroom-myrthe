// Slot op de tools van de showroom (optioneel).
//
// Zonder wachtwoord staan de tools open: iedereen met de link kan ze zien.
// Met wachtwoord opent alles onder /tools/ alleen met dat wachtwoord. De rest van de
// showroom is altijd openbaar.
// Het wachtwoord staat NIET in deze code: het is het geheim TOOL_WACHTWOORD, dat GitHub
// bij het online zetten aan Cloudflare doorgeeft (zie .github/workflows/online-zetten.yml).
// De online-zetstap geeft ook SLOT mee ("aan" of "uit"). Cloudflare bewaart een geheim dat
// eenmaal gezet is, ook als het later in GitHub wordt weggehaald. Met SLOT "uit" gaat het
// slot er dan toch echt af.
//
// Gebruikersnaam maakt niet uit; alleen het wachtwoord telt.
//
// Koppelingen met andere systemen (zie koppelingen.js) staan onder /tools/api/<naam>/. Die werken
// alleen als het slot aan staat: zonder wachtwoord weigert de Worker ze, ook als Cloudflare nog een
// oude sleutel bewaart.

import { koppelingen } from "./koppelingen.js";

export default {
  async fetch(request, env) {
    const pad = new URL(request.url).pathname;
    if (!isTool(pad)) {
      return env.ASSETS.fetch(request);
    }

    const api = isApi(pad);
    const wachtwoord = env.TOOL_WACHTWOORD;
    if (!wachtwoord || env.SLOT === "uit") {
      if (api) {
        return pagina(403, "Koppeling staat uit",
          "Een koppeling met een ander systeem werkt alleen als er een wachtwoord op de tools staat.");
      }
      return env.ASSETS.fetch(request); // geen slot: de tools staan open
    }

    if (await wachtwoordKlopt(request, wachtwoord)) {
      const antwoord = api ? await koppeling(request, env) : await env.ASSETS.fetch(request);
      const kopie = new Response(antwoord.body, antwoord);
      kopie.headers.set("Cache-Control", "private, no-store");
      return kopie;
    }

    const geweigerd = pagina(401, "Wachtwoord nodig",
      "Deze tool is afgeschermd. Vul het wachtwoord in dat je van de maker hebt gekregen. " +
      "De gebruikersnaam maakt niet uit.");
    geweigerd.headers.set("WWW-Authenticate", 'Basic realm="Tool", charset="UTF-8"');
    return geweigerd;
  },
};

// Hoort dit adres bij de tools? Ook rare schrijfwijzen (hoofdletters, %-codes, dubbele
// schuine strepen) tellen mee, zodat niemand om het slot heen kan.
function isTool(pad) {
  try {
    decodeURIComponent(pad);
  } catch {
    return true; // onleesbaar adres: voor de zekerheid op slot
  }
  return normaal(pad).startsWith("/tools");
}

// Hoort dit adres bij een koppeling (/tools/api/...)? Zelfde schrijfwijzen als bij isTool.
function isApi(pad) {
  return /^\/tools\/api(\/|$)/.test(normaal(pad));
}

function normaal(pad) {
  let p = pad;
  try {
    p = decodeURIComponent(pad);
  } catch {
    return pad.toLowerCase();
  }
  return p.replace(/\\/g, "/").replace(/\/{2,}/g, "/").toLowerCase();
}

// Voert een koppeling uit koppelingen.js uit. Een koppeling mag lezen (GET) en schrijven of
// versturen (POST, PUT, PATCH, DELETE); de koppelingfunctie bepaalt zelf welke methoden hij
// aanneemt. Andere methoden geven 405.
//
// Veiligheid:
// - Alles hiervoor zit al achter het wachtwoord (zie fetch hierboven).
// - De browser stuurt het wachtwoord (Basic Auth) ook mee bij verzoeken die een andere site
//   start. Daarom mag alles behalve GET alleen van de eigen site komen: Sec-Fetch-Site is
//   same-origin, of (bij een browser zonder Sec-Fetch-Site) de Origin-kop is gelijk aan dit adres.
//   Anders 403. Een GET mag dus nooit iets veranderen.
// - De body mag hoogstens MAX_BODY groot zijn (genoeg voor een foto). Daarboven 413.
// - De koppelingfunctie krijgt het verzoek zonder Authorization- en Cookie-kop, zodat het
//   wachtwoord van de tools niet per ongeluk naar het andere systeem gaat.
// - De sleutel blijft hier bij Cloudflare. De browser krijgt alleen een geslaagd antwoord in JSON,
//   CSV of platte tekst (of een leeg antwoord), zonder de kopregels van het andere systeem.
// - Een foutantwoord van het andere systeem gaat alleen als foutnummer door, bijvoorbeeld
//   {"fout": "...", "status": 422}. De body en kopregels van dat antwoord gaan nooit door, want
//   daar kan de sleutel in staan. Het foutnummer zelf is een getal tussen 100 en 599 en bevat dus
//   geen sleutel; wie het ziet, heeft het wachtwoord al. Exported voor de test.
export const MAX_BODY = 10 * 1024 * 1024; // 10 MB
const METHODEN = ["GET", "POST", "PUT", "PATCH", "DELETE"];
const VEILIGE_KOPPEN = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox",
};

export async function koppeling(request, env, lijst = koppelingen) {
  if (!METHODEN.includes(request.method)) {
    return json(405, { fout: "Deze methode kan niet bij een koppeling." });
  }
  if (request.method !== "GET" && !vanEigenSite(request)) {
    return json(403, { fout: "Dit verzoek komt niet van de eigen site." });
  }
  // De Worker kiest de koppeling op de genormaliseerde naam; de rest van het adres gaat als
  // losse, gedecodeerde stukken mee. Stukken die het adres van het andere systeem kunnen
  // veranderen (/, \, ?, #, . en ..) worden geweigerd.
  const ruw = new URL(request.url).pathname.replace(/\\/g, "/").split("/").filter(Boolean);
  let naam, rest;
  try {
    naam = decodeURIComponent(ruw[2] || "").toLowerCase();
    rest = ruw.slice(3).map((stuk) => decodeURIComponent(stuk));
  } catch {
    return json(400, { fout: "Dit adres klopt niet." });
  }
  if (rest.some((stuk) => /[\/\\?#]/.test(stuk) || stuk === "." || stuk === "..")) {
    return json(400, { fout: "Dit adres klopt niet." });
  }
  const doe = Object.hasOwn(lijst, naam) ? lijst[naam] : null;
  if (typeof doe !== "function") {
    return json(404, { fout: "Deze koppeling bestaat niet." });
  }
  const body = await leesBody(request);
  if (body === TE_GROOT) {
    return json(413, { fout: `Dit is te groot. Een koppeling neemt hoogstens ${MAX_BODY / 1024 / 1024} MB aan.` });
  }
  const koppen = new Headers(request.headers);
  koppen.delete("Authorization");
  koppen.delete("Cookie");
  const verzoek = new Request(request.url, { method: request.method, headers: koppen, body });

  let antwoord;
  try {
    antwoord = await doe(verzoek, env, rest);
  } catch {
    return json(502, { fout: "Het andere systeem gaf geen antwoord." });
  }
  if (!antwoord.ok) {
    await antwoord.body?.cancel();
    return json(502, { fout: `De koppeling gaf een fout: ${antwoord.status}.`, status: antwoord.status });
  }
  if (antwoord.status === 204 || antwoord.body === null) {
    return new Response(null, { status: 204, headers: VEILIGE_KOPPEN });
  }
  const soort = (antwoord.headers.get("Content-Type") || "").toLowerCase();
  if (!/^(application\/([a-z.+-]*\+)?json|text\/csv|text\/plain)\b/.test(soort)) {
    await antwoord.body.cancel();
    return json(502, { fout: "Het andere systeem gaf geen bruikbaar antwoord." });
  }
  return new Response(antwoord.body, {
    status: 200,
    headers: { "Content-Type": soort, ...VEILIGE_KOPPEN },
  });
}

// Komt dit verzoek van een pagina op deze eigen site?
function vanEigenSite(request) {
  const site = request.headers.get("Sec-Fetch-Site");
  if (site) return site === "same-origin";
  return request.headers.get("Origin") === new URL(request.url).origin;
}

// Leest de body tot hoogstens MAX_BODY. Telt de echte bytes, niet alleen de Content-Length-kop.
const TE_GROOT = Symbol("te groot");
async function leesBody(request) {
  if (request.method === "GET" || !request.body) return null;
  if (Number(request.headers.get("Content-Length")) > MAX_BODY) return TE_GROOT;
  const lezer = request.body.getReader();
  const delen = [];
  let totaal = 0;
  for (;;) {
    const { done, value } = await lezer.read();
    if (done) break;
    totaal += value.byteLength;
    if (totaal > MAX_BODY) {
      await lezer.cancel();
      return TE_GROOT;
    }
    delen.push(value);
  }
  const body = new Uint8Array(totaal);
  let plek = 0;
  for (const deel of delen) {
    body.set(deel, plek);
    plek += deel.byteLength;
  }
  return body;
}

function json(status, inhoud) {
  return new Response(JSON.stringify(inhoud), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

async function wachtwoordKlopt(request, wachtwoord) {
  const kop = request.headers.get("Authorization") || "";
  const [soort, gecodeerd] = kop.split(" ");
  if (!soort || soort.toLowerCase() !== "basic" || !gecodeerd) return false;

  let tekst;
  try {
    const bytes = Uint8Array.from(atob(gecodeerd), (c) => c.charCodeAt(0));
    tekst = new TextDecoder().decode(bytes);
  } catch {
    return false;
  }
  const dubbelepunt = tekst.indexOf(":");
  if (dubbelepunt < 0) return false;
  const ingevuld = tekst.slice(dubbelepunt + 1);

  // Vergelijk de vingerafdrukken in vaste tijd, zodat de responstijd niets verraadt.
  const [a, b] = await Promise.all([vingerafdruk(ingevuld), vingerafdruk(wachtwoord)]);
  return crypto.subtle.timingSafeEqual(a, b);
}

async function vingerafdruk(tekst) {
  return crypto.subtle.digest("SHA-256", new TextEncoder().encode(tekst));
}

function pagina(status, kop, uitleg) {
  const html = `<!doctype html>
<html lang="nl">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${kop}</title></head>
<body style="font-family:system-ui,sans-serif;max-width:640px;margin:80px auto;padding:0 20px">
<h1>${kop}</h1>
<p>${uitleg}</p>
<p><a href="/">Terug naar de showroom</a></p>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
  });
}
