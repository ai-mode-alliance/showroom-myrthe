// Test van het slot en de koppelingen in worker.js. Draaien: node --test test/worker.test.mjs
// (Node 20 of nieuwer; geen pakketten nodig.) Deze test hoort bij het sjabloon; in een
// showroom hoeft de deelnemer er niets mee.
import { test } from "node:test";
import assert from "node:assert/strict";

// Cloudflare heeft deze functie wel, Node niet.
crypto.subtle.timingSafeEqual ??= (a, b) => {
  const x = new Uint8Array(a), y = new Uint8Array(b);
  return x.length === y.length && x.every((v, i) => v === y[i]);
};

const { default: worker, koppeling, MAX_BODY } = await import("../worker.js");

const ASSETS = { fetch: async (r) => new Response("pagina " + new URL(r.url).pathname, { headers: { "Content-Type": "text/html" } }) };
const SLEUTEL = "nep-sleutel-123";
const aan = { ASSETS, TOOL_WACHTWOORD: "geheim12345", SLOT: "aan", KOPPEL_TEST: SLEUTEL };
const met = { Authorization: "Basic " + btoa("x:geheim12345") };
const fout = { Authorization: "Basic " + btoa("x:verkeerd-ww") };
const vraag = (pad, env, init) => worker.fetch(new Request("https://showroom.test" + pad, init), env);

test("zonder wachtwoord of met slot uit: koppeling geeft 403, tools staan open", async () => {
  for (const env of [{ ASSETS, KOPPEL_TEST: SLEUTEL }, { ...aan, SLOT: "uit" }]) {
    assert.equal((await vraag("/tools/api/x", env)).status, 403);
    assert.equal((await vraag("/tools/iets/", env)).status, 200);
  }
});

test("slot aan: zonder of met fout wachtwoord 401, ook bij rare schrijfwijzen", async () => {
  for (const pad of ["/tools/api/x", "/TOOLS/API/x", "/tools//api/x", "/tools%2fapi/x", "/tools\\api\\x", "/%74ools/api/x", "/tools/x/"]) {
    assert.equal((await vraag(pad, aan)).status, 401, pad);
    assert.equal((await vraag(pad, aan, { headers: fout })).status, 401, pad);
  }
  assert.equal((await vraag("/", aan)).status, 200);
});

test("met wachtwoord: onbekende naam 404", async () => {
  for (const naam of ["x", "__proto__", "constructor", "tostring"]) {
    assert.equal((await vraag("/tools/api/" + naam, aan, { headers: met })).status, 404, naam);
  }
});

const r = (pad, init) => new Request("https://showroom.test" + pad, init);
const lijst = {
  goed: async (req, env, rest) => new Response(JSON.stringify({ rest }), { headers: { "Content-Type": "application/json; charset=utf-8", "Set-Cookie": "a=1", "X-Sleutel": env.KOPPEL_TEST } }),
  fout: async (req, env) => new Response("ongeldige sleutel " + env.KOPPEL_TEST, { status: 401, headers: { "Content-Type": "application/json" } }),
  html: async () => new Response("<script>alert(1)</script>", { headers: { "Content-Type": "text/html" } }),
  kapot: async () => { throw new Error("weg"); },
  schrijf: async (req, env, rest) => {
    if (req.method !== "POST") return Response.json({ fout: "alleen POST" }, { status: 405 });
    const inhoud = await req.json();
    return Response.json({ rest, inhoud, wachtwoord: req.headers.get("Authorization"), koekje: req.headers.get("Cookie") },
      { headers: { "X-Sleutel": env.KOPPEL_TEST } });
  },
  leeg: async () => new Response(null, { status: 204, headers: { "X-Sleutel": SLEUTEL } }),
  weiger: async (req, env) => new Response("sleutel " + env.KOPPEL_TEST + " ongeldig", { status: 422, headers: { "Content-Type": "application/json", "X-Sleutel": env.KOPPEL_TEST } }),
};
// Via de hele Worker, met slot en wachtwoord, en een eigen lijst koppelingen.
const viaWorker = async (pad, init) => {
  const verzoek = new Request("https://showroom.test" + pad, init);
  const geweigerd = await worker.fetch(verzoek.clone(), aan);
  if (geweigerd.status === 401) return geweigerd;
  return koppeling(verzoek, aan, lijst);
};
const eigen = { "Sec-Fetch-Site": "same-origin", Origin: "https://showroom.test" };
const post = (koppen, body = JSON.stringify({ tekst: "hoi" })) => ({ method: "POST", headers: { ...koppen, "Content-Type": "application/json" }, body });

test("koppeling: alleen het resultaat gaat door, zonder kopregels van het andere systeem", async () => {
  const a = await koppeling(r("/tools/api/Goed/Abc/d%20e"), aan, lijst);
  assert.equal(a.status, 200);
  assert.deepEqual(await a.json(), { rest: ["Abc", "d e"] });
  assert.equal(a.headers.get("Set-Cookie"), null);
  assert.equal(a.headers.get("X-Sleutel"), null);
  assert.equal(a.headers.get("X-Content-Type-Options"), "nosniff");
});

test("koppeling: foutantwoord, HTML of een crash gaan niet door naar de browser", async () => {
  for (const naam of ["fout", "html", "kapot"]) {
    const a = await koppeling(r("/tools/api/" + naam), aan, lijst);
    assert.equal(a.status, 502, naam);
    assert.ok(!(await a.text()).includes(SLEUTEL), naam);
  }
});

test("koppeling: stukken die het adres van het andere systeem veranderen, worden geweigerd", async () => {
  for (const pad of ["/tools/api/goed/..%2fadmin", "/tools/api/goed/a%2fb", "/tools/api/goed/%2e%2e", "/tools/api/goed/a%3fb", "/tools/api/goed/a%23b", "/tools/api/goed/%E0%A4%A"]) {
    const s = (await koppeling(r(pad), aan, lijst)).status;
    assert.ok(s === 400 || s === 404, pad + " gaf " + s);
  }
});

test("schrijven: POST van de eigen site met wachtwoord werkt", async () => {
  for (const koppen of [{ ...met, ...eigen }, { ...met, Origin: "https://showroom.test" }]) {
    const a = await koppeling(r("/tools/api/schrijf/123", post({ ...koppen, Cookie: "c=1" })), aan, lijst);
    assert.equal(a.status, 200);
    const inhoud = await a.json();
    assert.deepEqual(inhoud.rest, ["123"]);
    assert.deepEqual(inhoud.inhoud, { tekst: "hoi" });
    assert.equal(inhoud.wachtwoord, null, "wachtwoord gaat niet naar de koppeling");
    assert.equal(inhoud.koekje, null, "cookies gaan niet naar de koppeling");
    assert.equal(a.headers.get("X-Sleutel"), null);
    assert.equal(a.headers.get("X-Content-Type-Options"), "nosniff");
  }
  const leeg = await koppeling(r("/tools/api/leeg", { method: "DELETE", headers: eigen }), aan, lijst);
  assert.equal(leeg.status, 204);
  assert.equal(leeg.headers.get("X-Sleutel"), null);
});

test("schrijven: POST van een andere site geeft 403, ook met wachtwoord", async () => {
  for (const koppen of [
    { "Sec-Fetch-Site": "cross-site", Origin: "https://kwaad.example" },
    { "Sec-Fetch-Site": "same-site", Origin: "https://ander.showroom.test" },
    { "Sec-Fetch-Site": "cross-site", Origin: "https://showroom.test" },
    { Origin: "https://kwaad.example" },
    { Origin: "null" },
    {},
  ]) {
    const a = await worker.fetch(new Request("https://showroom.test/tools/api/schrijf", post({ ...met, ...koppen })), aan);
    assert.equal(a.status, 403, JSON.stringify(koppen));
    assert.equal((await koppeling(r("/tools/api/schrijf", post(koppen)), aan, lijst)).status, 403, JSON.stringify(koppen));
  }
});

test("schrijven: POST zonder of met fout wachtwoord geeft 401", async () => {
  assert.equal((await viaWorker("/tools/api/schrijf", post(eigen))).status, 401);
  assert.equal((await viaWorker("/tools/api/schrijf", post({ ...eigen, ...fout }))).status, 401);
  assert.equal((await viaWorker("/tools/api/schrijf", post({ ...eigen, ...met }))).status, 200);
});

test("schrijven: een te grote body geeft 413, ook zonder of met valse Content-Length", async () => {
  const groot = new Uint8Array(MAX_BODY + 1);
  const a = await koppeling(r("/tools/api/schrijf", { method: "POST", headers: eigen, body: groot }), aan, lijst);
  assert.equal(a.status, 413);
  const b = await koppeling(r("/tools/api/schrijf", { method: "POST", headers: { ...eigen, "Content-Length": String(MAX_BODY + 1) }, body: "{}" }), aan, lijst);
  assert.equal(b.status, 413);
  const stroom = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(MAX_BODY)); c.enqueue(new Uint8Array(10)); c.close(); } });
  const c = await koppeling(r("/tools/api/schrijf", { method: "POST", headers: eigen, body: stroom, duplex: "half" }), aan, lijst);
  assert.equal(c.status, 413);
  const precies = await koppeling(r("/tools/api/leeg", { method: "POST", headers: eigen, body: new Uint8Array(MAX_BODY) }), aan, lijst);
  assert.equal(precies.status, 204);
});

test("andere methoden (HEAD, OPTIONS, TRACE) geven 405", async () => {
  for (const method of ["HEAD", "OPTIONS"]) {
    assert.equal((await vraag("/tools/api/schrijf", aan, { method, headers: { ...met, ...eigen } })).status, 405, method);
  }
  // Node kan geen TRACE-Request maken; de Worker kijkt alleen naar url, method en headers.
  const trace = { url: "https://showroom.test/tools/api/schrijf", method: "TRACE", headers: new Headers(eigen), body: null };
  assert.equal((await koppeling(trace, aan, lijst)).status, 405);
});

test("schrijven: een fout van het andere systeem gaat alleen als foutnummer door, zonder sleutel", async () => {
  const a = await koppeling(r("/tools/api/weiger", post(eigen)), aan, lijst);
  assert.equal(a.status, 502);
  assert.equal(a.headers.get("X-Sleutel"), null);
  const tekst = await a.text();
  assert.ok(!tekst.includes(SLEUTEL));
  assert.deepEqual(JSON.parse(tekst), { fout: "De koppeling gaf een fout: 422.", status: 422 });
  const b = await koppeling(r("/tools/api/schrijf", { method: "PUT", headers: eigen, body: "{}" }), aan, lijst);
  assert.equal(b.status, 502);
  assert.equal((await b.json()).status, 405);
});
