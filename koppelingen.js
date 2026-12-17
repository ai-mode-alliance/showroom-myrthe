// Koppelingen met andere systemen: gegevens lezen, iets terugzetten of iets versturen.
//
// Hoe het werkt: een tool in de browser vraagt /tools/api/<naam> op (bijvoorbeeld
// fetch("/tools/api/producten")). Dat adres valt onder het wachtwoord van de tools. Deze code draait
// bij Cloudflare, niet in de browser: hij praat met het andere systeem en geeft alleen het resultaat
// terug. De browser ziet de sleutel nooit.
//
// De sleutel staat niet in deze code. Het is een geheim in GitHub met een naam die begint met KOPPEL_
// (bijvoorbeeld KOPPEL_SHOPWARE), dat de deelnemer zelf zet. Met één regel in het blok "Koppelingen" van
// .github/workflows/online-zetten.yml gaat het bij het online zetten mee naar Cloudflare en staat het
// hier als env.KOPPEL_SHOPWARE. Zonder wachtwoord op de tools (TOOL_WACHTWOORD)
// gaat een koppeling niet online. Een AI-dienst (OpenAI, Claude API, Gemini) koppel je op dezelfde manier.
//
// Een koppeling is een functie (request, env, rest):
// - request is het verzoek van de tool, zonder wachtwoord en cookies. Lees een body met
//   request.json(), request.text() of request.formData() (bijvoorbeeld voor een foto).
// - env bevat de sleutels (env.KOPPEL_...).
// - rest zijn de stukken van het adres na de naam: bij /tools/api/tekst/123 is rest ["123"].
// De functie bepaalt zelf welke methoden hij aanneemt (GET om te lezen; POST, PUT, PATCH of DELETE om
// te schrijven of te versturen). De Worker laat alleen die vijf door, schrijven alleen vanaf de
// eigen site, en een body van hoogstens 10 MB.
//
// Regels:
// - Gebruik een sleutel met alleen de rechten die de tool nodig heeft. Laat de tool alleen iets zien,
//   dan is een sleutel die alleen mag lezen genoeg.
// - Een GET verandert nooit iets. Schrijven of versturen gaat altijd met POST, PUT, PATCH of DELETE.
// - Zet de sleutel nooit in een antwoord, een foutmelding of een log.
// - Stuur alleen door wat nodig is, en controleer wat de tool meestuurt.
// - Geeft het andere systeem een fout, dan krijgt de tool alleen het foutnummer (bijvoorbeeld 422),
//   niet de foutmelding zelf.
//
// Voorbeeld 1, lezen:
//
// export const koppelingen = {
//   producten: (request, env) => {
//     if (request.method !== "GET") return Response.json({ fout: "Alleen lezen." }, { status: 405 });
//     return fetch("https://api.voorbeeld.nl/v1/products?limit=50", {
//       headers: { Authorization: `Bearer ${env.KOPPEL_VOORBEELD}`, Accept: "application/json" },
//     });
//   },
// };
//
// Voorbeeld 2, schrijven: een nieuwe producttekst terugzetten. De tool doet, na een klik van de
// gebruiker:
//   fetch("/tools/api/tekst/123", { method: "PATCH", headers: { "Content-Type": "application/json" },
//     body: JSON.stringify({ beschrijving: "Nieuwe tekst" }) })
//
// export const koppelingen = {
//   tekst: async (request, env, rest) => {
//     if (request.method !== "PATCH") return Response.json({ fout: "Alleen PATCH." }, { status: 405 });
//     const { beschrijving } = await request.json();
//     if (!rest[0] || typeof beschrijving !== "string" || beschrijving.length > 5000) {
//       return Response.json({ fout: "Geen geldige tekst." }, { status: 422 });
//     }
//     return fetch(`https://api.voorbeeld.nl/v1/products/${encodeURIComponent(rest[0])}`, {
//       method: "PATCH",
//       headers: {
//         Authorization: `Bearer ${env.KOPPEL_VOORBEELD}`,
//         "Content-Type": "application/json",
//         Accept: "application/json",
//       },
//       body: JSON.stringify({ description: beschrijving }),
//     });
//   },
// };

export const koppelingen = {};
