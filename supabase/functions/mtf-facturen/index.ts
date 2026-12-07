// Facturen van Mom's Thai Food: maken in het beheer, betaalvoorwaarden (aanbetaling + restant) en betalen met iDEAL via Mollie.
//
// Drie soorten aanroepen (altijd POST met JSON, veld "actie"):
//  1. Klant, zonder login, met de geheime code uit de factuurlink:  bekijk, betaal
//  2. Beheer (persoonlijk account met recht Financiën, of eigenaar): lijst, instellingen_opslaan, opslaan, verwijderen,
//     definitief, versturen, termijn_betaald, annuleren
//  3. Mollie:  ?webhook=1  (alleen het betaal-ID komt binnen; de status halen we zelf op bij Mollie)
//
// Geheimen: MOLLIE_API_KEY (bestaat al voor online betalen), RESEND_API_KEY (bestaat al voor mail).
// verify_jwt staat uit; deze functie controleert zelf wie er aanklopt.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const SITE = "https://momsthaifood.nl";
const ORIGINS = ["https://momsthaifood.nl", "https://www.momsthaifood.nl", "https://bestellen.momsthaifood.nl", "https://moms-thai-food-bestellen.vercel.app"];
const AFZENDER = "Mom's Thai Food <bestellingen@mail.momsthaifood.nl>";
const BTW_TARIEVEN = [0, 9, 21];
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
class Fout extends Error { status: number; constructor(m: string, status = 400) { super(m); this.status = status; } }
const antwoord = (status: number, data: unknown) =>
  new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
// deno-lint-ignore no-explicit-any
type Elk = any;
async function ok(q: Elk) { const r = await q; if (r.error) throw r.error; return r.data; }
const uuid = (v: unknown) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const tekst = (v: unknown, max = 200) => String(v ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").trim().slice(0, max);
const datum = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v + "T12:00:00Z")) ? v : null);
const rond = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const euro = (n: unknown) => new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR" }).format(Number(n) || 0);
const dag = (d: unknown) => d ? new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(String(d).slice(0, 10) + "T12:00:00Z")) : "";
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const mollieKey = () => Deno.env.get("MOLLIE_API_KEY") || "";

async function mollie(path: string, init: RequestInit = {}) {
  const r = await fetch("https://api.mollie.com/v2/" + path, { ...init, headers: { Authorization: "Bearer " + mollieKey(), "Content-Type": "application/json" }, signal: AbortSignal.timeout(15000) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Fout(d?.detail || "De betaaldienst gaf een foutmelding", 502);
  return d;
}

/* ---------- Bedragen ---------- */
function leesRegels(invoer: unknown) {
  if (!Array.isArray(invoer) || !invoer.length) throw new Fout("Voeg minstens één regel toe");
  if (invoer.length > 60) throw new Fout("Maximaal 60 regels per factuur");
  return invoer.map((r: Elk, i: number) => {
    const omschrijving = tekst(r?.omschrijving, 200), aantal = Number(r?.aantal), prijs = Number(r?.prijs), btw = Number(r?.btw);
    if (!omschrijving) throw new Fout(`Regel ${i + 1}: vul een omschrijving in`);
    if (!Number.isFinite(aantal) || aantal <= 0 || aantal > 100000) throw new Fout(`Regel ${i + 1}: vul een geldig aantal in`);
    if (!Number.isFinite(prijs) || Math.abs(prijs) > 100000) throw new Fout(`Regel ${i + 1}: vul een geldige prijs in`);
    if (!BTW_TARIEVEN.includes(btw)) throw new Fout(`Regel ${i + 1}: kies 0%, 9% of 21% btw`);
    return { omschrijving, toelichting: tekst(r?.toelichting, 300), aantal, prijs: rond(prijs), btw };
  });
}
const regelBedrag = (r: Elk) => rond(Number(r.aantal) * Number(r.prijs));
const totaalVan = (regels: Elk[]) => rond(regels.reduce((t, r) => t + regelBedrag(r), 0));
function leesTermijnen(invoer: unknown, totaal: number) {
  if (!Array.isArray(invoer) || !invoer.length) throw new Fout("Kies de betaalvoorwaarden");
  if (invoer.length > 6) throw new Fout("Maximaal 6 betaaltermijnen");
  const lijst = invoer.map((t: Elk, i: number) => {
    const procent = rond(Number(t?.procent));
    if (!Number.isFinite(procent) || procent <= 0 || procent > 100) throw new Fout(`Termijn ${i + 1}: vul een percentage tussen 1 en 100 in`);
    return { volgorde: i + 1, omschrijving: tekst(t?.omschrijving, 80) || (invoer.length === 1 ? "Volledig bedrag" : `Termijn ${i + 1}`), procent, vervaldatum: datum(t?.vervaldatum), bedrag: 0 };
  });
  if (Math.abs(lijst.reduce((s, t) => s + t.procent, 0) - 100) > 0.01) throw new Fout("De betaaltermijnen moeten samen 100% zijn");
  let rest = totaal;
  lijst.forEach((t, i) => { t.bedrag = i === lijst.length - 1 ? rond(rest) : rond(totaal * t.procent / 100); rest -= t.bedrag; });
  return lijst;
}
function btwOverzicht(regels: Elk[], kor: boolean) {
  if (kor) return [];
  const per = new Map<number, number>();
  for (const r of regels) per.set(Number(r.btw), rond((per.get(Number(r.btw)) || 0) + regelBedrag(r)));
  return [...per.entries()].sort((a, b) => a[0] - b[0]).map(([tarief, incl]) => { const btw = rond(incl * tarief / (100 + tarief)); return { tarief, excl: rond(incl - btw), btw }; });
}
function afzenderVan(s: Elk) {
  return { bedrijfsnaam: s.bedrijfsnaam, adres: s.adres, postcode_plaats: s.postcode_plaats, kvk: s.kvk, btw_nummer: s.btw_nummer, kor: !!s.kor, iban: s.iban, iban_tnv: s.iban_tnv, email: s.email, telefoon: s.telefoon, website: s.website, voettekst: s.voettekst };
}
const link = (f: Elk) => `${SITE}/factuur?t=${f.token}`;

/* Wat de klant (en het voorbeeld in het beheer) van een factuur te zien krijgt. */
function voorKlant(f: Elk, termijnen: Elk[], instellingen: Elk) {
  const afzender = f.afzender || afzenderVan(instellingen);
  return {
    nummer: f.nummer, status: f.status, klant_naam: f.klant_naam, klant_bedrijf: f.klant_bedrijf, klant_adres: f.klant_adres, klant_postcode_plaats: f.klant_postcode_plaats,
    referentie: f.referentie, omschrijving: f.omschrijving, factuurdatum: f.factuurdatum, leverdatum: f.leverdatum, regels: f.regels, opmerking: f.opmerking, totaal: Number(f.totaal),
    afzender, btw: btwOverzicht(f.regels || [], !!afzender.kor),
    termijnen: termijnen.map((t) => ({ id: t.id, omschrijving: t.omschrijving, procent: Number(t.procent), bedrag: Number(t.bedrag), vervaldatum: t.vervaldatum, status: t.status, betaald_op: t.betaald_op, betaald_via: t.betaald_via })),
    online: !!mollieKey(),
  };
}

/* ---------- Betaling verwerken ---------- */
async function mail(to: string[], subject: string, html: string, text: string, idem: string, extra: Elk = {}) {
  const key = Deno.env.get("RESEND_API_KEY"); if (!key) throw new Fout("De maildienst is niet ingesteld", 503);
  const r = await fetch("https://api.resend.com/emails", { method: "POST", signal: AbortSignal.timeout(15000), headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "Idempotency-Key": idem },
    body: JSON.stringify({ from: AFZENDER, to, subject, text, html: `<!doctype html><html lang="nl"><head><meta charset="utf-8"><title>${esc(subject)}</title></head><body style="background:#fffaf4;color:#262222;font-family:Arial,sans-serif;padding:24px;line-height:1.6"><h1 style="color:#940c0d;margin-top:0">Mom’s Thai Food</h1>${html}<p style="color:#6b6460">Thais eten bij jou thuis!</p></body></html>`, ...extra }) });
  if (!r.ok) throw new Fout("De mail kon niet worden verstuurd (fout " + r.status + ")", 502);
}
/* Zet een termijn op betaald (één keer), werkt de factuurstatus bij en meldt het aan het beheer. */
async function termijnBetaald(root: Elk, termijnId: string, via: string, mollieStatus: string | null, melden = true) {
  const t = await ok(root.from("mtf_factuur_termijnen").update({ status: "betaald", betaald_op: new Date().toISOString(), betaald_via: via, ...(mollieStatus ? { mollie_status: mollieStatus } : {}) }).eq("id", termijnId).eq("status", "open").select("*").maybeSingle());
  if (!t) return false;
  const open = await ok(root.from("mtf_factuur_termijnen").select("id").eq("factuur_id", t.factuur_id).eq("status", "open"));
  const f = await ok(root.from("mtf_facturen").update({ ...(open.length ? {} : { status: "betaald" }), updated_at: new Date().toISOString() }).eq("id", t.factuur_id).eq("status", "open").select("*").maybeSingle())
    ?? await ok(root.from("mtf_facturen").select("*").eq("id", t.factuur_id).single());
  if (!melden) return true;
  const titel = `Betaling ontvangen: ${euro(t.bedrag)}`, regel = `${t.omschrijving} van factuur ${f.nummer} (${f.klant_bedrijf || f.klant_naam}) is betaald via ${via}.` + (open.length ? "" : " De factuur is nu volledig betaald.");
  try { await root.rpc("mtf_push_queue", { p_location: "spijkenisse", p_category: "betaling", p_user: null, p_title: titel, p_body: regel, p_tag: "factuur-" + t.id }); } catch { /* melding is extra */ }
  try {
    const s = await ok(root.from("mtf_factuur_instellingen").select("email").eq("id", 1).single());
    if (s.email) await mail([s.email], `${titel} – factuur ${f.nummer}`, `<p>${esc(regel)}</p><p><a href="${SITE}/admin">Open het beheer</a></p>`, regel, "mtf-factuur-betaald-" + t.id);
  } catch (e) { console.error("melding betaling", e); }
  return true;
}
/* Haalt de stand van een lopende Mollie-betaling op en verwerkt die. */
async function ververs(root: Elk, t: Elk) {
  if (t.status !== "open" || !t.mollie_id || !mollieKey()) return t;
  const p = await mollie("payments/" + t.mollie_id);
  if (p.status === "paid") { await termijnBetaald(root, t.id, p.method === "ideal" ? "iDEAL" : (p.method || "online"), p.status); return { ...t, status: "betaald", betaald_op: new Date().toISOString(), betaald_via: "iDEAL" }; }
  if (p.status !== t.mollie_status) await ok(root.from("mtf_factuur_termijnen").update({ mollie_status: p.status }).eq("id", t.id).eq("status", "open"));
  return { ...t, mollie_status: p.status };
}

/* ---------- Wie klopt er aan (beheer) ---------- */
async function beheerder(root: Elk, req: Request) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token || token.length > 5000) throw new Fout("Log in met je persoonlijke account", 401);
  if (token === Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")) return { naam: "systeem" };
  const { data: u, error } = await root.auth.getUser(token);
  if (!error && u?.user) {
    const ik = await ok(root.from("mtf_staff").select("name,email,owner,active,permissions").eq("user_id", u.user.id).maybeSingle());
    if (!ik?.active || !(ik.owner || ik.permissions?.finance)) throw new Fout("Je hebt geen rechten voor Facturen", 403);
    return { naam: ik.name || ik.email };
  }
  // Oudere of vervangen servicesleutels: de Data API bepaalt of de sleutel bij de privétabellen mag.
  let service = !token.startsWith("eyJ");
  if (!service) { try { service = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")))?.role === "service_role"; } catch { service = false; } }
  if (service) {
    try {
      const r = await fetch(Deno.env.get("SUPABASE_URL") + "/rest/v1/mtf_factuur_instellingen?select=id&limit=1", { headers: { apikey: token, Authorization: "Bearer " + token }, signal: AbortSignal.timeout(5000) });
      const d = r.ok ? await r.json() : null;
      if (Array.isArray(d) && d.length === 1) return { naam: "systeem" };
    } catch { /* geen toegang */ }
  }
  throw new Fout("Log opnieuw in", 401);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return antwoord(405, { fout: "POST verplicht" });
  const root = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  /* Webhook van Mollie */
  if (new URL(req.url).searchParams.get("webhook") === "1") {
    try {
      const id = String((await req.formData()).get("id") || "");
      if (!/^tr_[A-Za-z0-9]+$/.test(id) || !mollieKey()) return new Response("ok");
      const t = await ok(root.from("mtf_factuur_termijnen").select("*").eq("mollie_id", id).maybeSingle());
      if (t) await ververs(root, t);
      return new Response("ok");
    } catch (e) { console.error("webhook", e); return new Response("retry", { status: 500 }); }
  }

  try {
    const body = await req.json().catch(() => ({}));
    const actie = String(body?.actie || "");
    const instellingen = () => ok(root.from("mtf_factuur_instellingen").select("*").eq("id", 1).single());
    const termijnenVan = (id: string) => ok(root.from("mtf_factuur_termijnen").select("*").eq("factuur_id", id).order("volgorde"));

    /* ---- Klant ---- */
    if (actie === "bekijk" || actie === "betaal") {
      const code = String(body.token || "");
      if (!/^[a-f0-9]{40,80}$/.test(code)) throw new Fout("Deze factuurlink klopt niet", 404);
      const f = await ok(root.from("mtf_facturen").select("*").eq("token", code).maybeSingle());
      if (!f) throw new Fout("Deze factuur bestaat niet (meer)", 404);
      let termijnen = await termijnenVan(f.id);

      if (actie === "bekijk") {
        // Terug van de bank: stand van lopende betalingen ophalen, zodat de klant direct "betaald" ziet.
        if (body.ververs === true && f.status === "open") { termijnen = await Promise.all(termijnen.map((t: Elk) => ververs(root, t).catch(() => t))); }
        const nu = body.ververs === true ? await ok(root.from("mtf_facturen").select("*").eq("id", f.id).single()) : f;
        return antwoord(200, { ok: true, factuur: voorKlant(nu, termijnen, await instellingen()) });
      }

      if (f.status === "concept") throw new Fout("Deze factuur is nog niet definitief");
      if (f.status === "geannuleerd") throw new Fout("Deze factuur is geannuleerd");
      if (!mollieKey()) throw new Fout("Online betalen is nog niet ingesteld", 503);
      let t = termijnen.find((x: Elk) => x.id === body.termijn_id);
      if (!t) throw new Fout("Betaaltermijn niet gevonden", 404);
      t = await ververs(root, t);
      if (t.status === "betaald") return antwoord(200, { ok: true, betaald: true });
      if (Number(t.bedrag) <= 0) throw new Fout("Voor deze termijn hoeft niets betaald te worden");
      if (t.mollie_id && t.mollie_status === "open") {
        const p = await mollie("payments/" + t.mollie_id);
        if (p.status === "open" && p?._links?.checkout?.href) return antwoord(200, { ok: true, checkout: p._links.checkout.href });
      }
      const origin = ORIGINS.includes(body.origin) ? body.origin : SITE;
      const p = await mollie("payments", { method: "POST", body: JSON.stringify({
        amount: { currency: "EUR", value: Number(t.bedrag).toFixed(2) },
        description: `Mom's Thai Food factuur ${f.nummer} - ${t.omschrijving}`.slice(0, 255),
        redirectUrl: `${origin}/factuur?t=${f.token}&terug=1`,
        webhookUrl: `${Deno.env.get("SUPABASE_URL")}/functions/v1/mtf-facturen?webhook=1`,
        metadata: { soort: "factuur", factuur_id: f.id, termijn_id: t.id, nummer: f.nummer },
        locale: "nl_NL",
      }) });
      await ok(root.from("mtf_factuur_termijnen").update({ mollie_id: p.id, mollie_status: p.status }).eq("id", t.id).eq("status", "open"));
      return antwoord(200, { ok: true, checkout: p?._links?.checkout?.href });
    }

    /* ---- Beheer ---- */
    const ik = await beheerder(root, req);
    const factuur = async (id: unknown) => { if (!uuid(id)) throw new Fout("Factuur niet gevonden", 404); const f = await ok(root.from("mtf_facturen").select("*").eq("id", id).maybeSingle()); if (!f) throw new Fout("Factuur niet gevonden", 404); return f; };
    const compleet = async (f: Elk) => ({ ...f, link: link(f), termijnen: await termijnenVan(f.id) });

    if (actie === "lijst") {
      const [facturen, termijnen, s] = await Promise.all([
        ok(root.from("mtf_facturen").select("*").order("created_at", { ascending: false }).limit(300)),
        ok(root.from("mtf_factuur_termijnen").select("*").order("volgorde").limit(2000)),
        instellingen(),
      ]);
      return antwoord(200, { ok: true, instellingen: s, online: { actief: !!mollieKey(), test: mollieKey().startsWith("test_") },
        facturen: facturen.map((f: Elk) => ({ ...f, link: link(f), termijnen: termijnen.filter((t: Elk) => t.factuur_id === f.id) })) });
    }

    if (actie === "instellingen_opslaan") {
      const p = body.instellingen || {};
      const rij: Elk = { bedrijfsnaam: tekst(p.bedrijfsnaam, 120), adres: tekst(p.adres, 160), postcode_plaats: tekst(p.postcode_plaats, 120), kvk: tekst(p.kvk, 20), btw_nummer: tekst(p.btw_nummer, 20).toUpperCase(), kor: p.kor === true,
        iban: tekst(p.iban, 40).toUpperCase(), iban_tnv: tekst(p.iban_tnv, 120), email: tekst(p.email, 200).toLowerCase(), telefoon: tekst(p.telefoon, 40), website: tekst(p.website, 120), prefix: tekst(p.prefix, 8), voettekst: tekst(p.voettekst, 600), updated_at: new Date().toISOString() };
      if (!rij.bedrijfsnaam) throw new Fout("Vul de bedrijfsnaam in");
      if (rij.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rij.email)) throw new Fout("Het e-mailadres klopt niet");
      if (!/^[A-Za-z0-9-]{0,8}$/.test(rij.prefix)) throw new Fout("Het voorvoegsel mag alleen letters, cijfers en een streepje bevatten");
      const btw = Number(p.btw_standaard); if (BTW_TARIEVEN.includes(btw)) rij.btw_standaard = btw;
      if (p.volgnummer !== undefined && p.volgnummer !== "") {
        const n = Number(p.volgnummer), huidig = await instellingen();
        if (!Number.isInteger(n) || n < 1 || n > 999999) throw new Fout("Het volgende factuurnummer moet een heel getal zijn");
        if (n < huidig.volgnummer) throw new Fout(`Het volgende factuurnummer kan niet lager dan ${huidig.volgnummer} worden: die nummers zijn al gebruikt`);
        rij.volgnummer = n;
      }
      return antwoord(200, { ok: true, instellingen: await ok(root.from("mtf_factuur_instellingen").update(rij).eq("id", 1).select("*").single()) });
    }

    if (actie === "opslaan") {
      const p = body.factuur || {};
      const regels = leesRegels(p.regels), totaal = totaalVan(regels);
      if (totaal < 0) throw new Fout("Het totaal kan niet negatief zijn");
      const termijnen = leesTermijnen(p.termijnen, totaal);
      const email = tekst(p.klant_email, 200).toLowerCase();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Fout("Het e-mailadres van de klant klopt niet");
      const rij = { klant_naam: tekst(p.klant_naam, 120), klant_bedrijf: tekst(p.klant_bedrijf, 120), klant_email: email, klant_telefoon: tekst(p.klant_telefoon, 40), klant_adres: tekst(p.klant_adres, 160), klant_postcode_plaats: tekst(p.klant_postcode_plaats, 120),
        referentie: tekst(p.referentie, 80), omschrijving: tekst(p.omschrijving, 160), factuurdatum: datum(p.factuurdatum) || new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Amsterdam" }).format(new Date()), leverdatum: datum(p.leverdatum),
        regels, opmerking: tekst(p.opmerking, 1000), totaal, updated_at: new Date().toISOString() };
      if (!rij.klant_naam && !rij.klant_bedrijf) throw new Fout("Vul de naam van de klant of het bedrijf in");
      let f: Elk;
      if (p.id) {
        const oud = await factuur(p.id);
        if (oud.status !== "concept") throw new Fout("Een definitieve factuur kan niet meer worden gewijzigd. Annuleer hem en maak een nieuwe.");
        f = await ok(root.from("mtf_facturen").update(rij).eq("id", oud.id).eq("status", "concept").select("*").single());
        await ok(root.from("mtf_factuur_termijnen").delete().eq("factuur_id", f.id));
      } else f = await ok(root.from("mtf_facturen").insert({ ...rij, aangemaakt_door: ik.naam, token: [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("") }).select("*").single());
      await ok(root.from("mtf_factuur_termijnen").insert(termijnen.map((t) => ({ ...t, factuur_id: f.id }))));
      return antwoord(200, { ok: true, factuur: await compleet(f) });
    }

    if (actie === "verwijderen") {
      const f = await factuur(body.id);
      if (f.status !== "concept") throw new Fout("Alleen een concept kan worden verwijderd. Een definitieve factuur kun je annuleren.");
      await ok(root.from("mtf_facturen").delete().eq("id", f.id).eq("status", "concept"));
      return antwoord(200, { ok: true });
    }

    if (actie === "definitief") {
      const f = await factuur(body.id);
      if (f.status !== "concept") return antwoord(200, { ok: true, factuur: await compleet(f) });
      const s = await instellingen();
      const mist = [!s.bedrijfsnaam && "bedrijfsnaam", !s.adres && "adres", !s.postcode_plaats && "postcode en plaats", !s.kvk && "KvK-nummer", !s.kor && !s.btw_nummer && "btw-nummer (of vink de kleineondernemersregeling aan)"].filter(Boolean);
      if (mist.length) throw new Fout("Vul eerst bij Bedrijfsgegevens in: " + mist.join(", ") + ". Die gegevens zijn verplicht op een factuur.");
      if (!(Number(f.totaal) > 0)) throw new Fout("Het totaal van de factuur is € 0");
      await ok(root.rpc("mtf_factuur_definitief", { p_id: f.id, p_afzender: afzenderVan(s) }));
      return antwoord(200, { ok: true, factuur: await compleet(await factuur(f.id)) });
    }

    if (actie === "versturen") {
      const f = await factuur(body.id);
      if (f.status === "concept") throw new Fout("Maak de factuur eerst definitief");
      if (f.status === "geannuleerd") throw new Fout("Deze factuur is geannuleerd");
      const naar = tekst(body.email || f.klant_email, 200).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(naar)) throw new Fout("Vul het e-mailadres van de klant in");
      const termijnen = await termijnenVan(f.id), s = f.afzender || afzenderVan(await instellingen()), bericht = tekst(body.bericht, 2000);
      const open = termijnen.filter((t: Elk) => t.status === "open");
      const rijen = termijnen.map((t: Elk) => `<tr><td style="padding:8px 12px 8px 0;border-bottom:1px solid #eadfd2">${esc(t.omschrijving)}${t.vervaldatum && t.status === "open" ? `<br><span style="color:#6b6460;font-size:13px">uiterlijk ${esc(dag(t.vervaldatum))}</span>` : ""}</td><td style="padding:8px 0;border-bottom:1px solid #eadfd2;text-align:right;white-space:nowrap"><strong>${esc(euro(t.bedrag))}</strong>${t.status === "betaald" ? '<br><span style="color:#1d7a3a;font-size:13px">betaald</span>' : ""}</td></tr>`).join("");
      const html = `<p>Beste ${esc(f.klant_naam || f.klant_bedrijf)},</p>${bericht ? `<p style="white-space:pre-wrap">${esc(bericht)}</p>` : `<p>Hierbij ontvang je factuur <strong>${esc(f.nummer)}</strong>${f.omschrijving ? " voor " + esc(f.omschrijving) : ""}.</p>`}
<table style="border-collapse:collapse;width:100%;max-width:460px;margin:8px 0 4px">${rijen}<tr><td style="padding:10px 12px 0 0">Totaal factuur</td><td style="padding:10px 0 0;text-align:right"><strong>${esc(euro(f.totaal))}</strong></td></tr></table>
<p><a style="background:#940c0d;color:#fff;padding:14px 22px;display:inline-block;border-radius:8px;text-decoration:none;font-weight:bold" href="${link(f)}">${open.length ? "Bekijk de factuur en betaal met iDEAL" : "Bekijk de factuur"}</a></p>
<p style="font-size:13px;color:#6b6460">Werkt de knop niet? Open dan deze link: ${link(f)}<br>Op de factuurpagina kun je de factuur ook afdrukken of als pdf bewaren.</p><p>Met vriendelijke groet,<br>${esc(s.bedrijfsnaam)}</p>`;
      const plat = `Beste ${f.klant_naam || f.klant_bedrijf},\n\n${bericht || `Hierbij ontvang je factuur ${f.nummer}${f.omschrijving ? " voor " + f.omschrijving : ""}.`}\n\n${termijnen.map((t: Elk) => `${t.omschrijving}: ${euro(t.bedrag)}${t.status === "betaald" ? " (betaald)" : t.vervaldatum ? " (uiterlijk " + dag(t.vervaldatum) + ")" : ""}`).join("\n")}\nTotaal factuur: ${euro(f.totaal)}\n\nBekijk de factuur en betaal met iDEAL: ${link(f)}\n\nMet vriendelijke groet,\n${s.bedrijfsnaam}`;
      const nu = new Date().toISOString();
      await mail([naar], `Factuur ${f.nummer} – ${s.bedrijfsnaam}`, html, plat, `mtf-factuur-${f.id}-${nu.slice(0, 16)}`, { reply_to: s.email || "info@momsthaifood.nl", ...(s.email && s.email !== naar ? { bcc: [s.email] } : {}) });
      const bij = await ok(root.from("mtf_facturen").update({ verstuurd_op: nu, verstuurd_naar: naar, ...(f.klant_email ? {} : { klant_email: naar }), updated_at: nu }).eq("id", f.id).select("*").single());
      return antwoord(200, { ok: true, factuur: await compleet(bij) });
    }

    if (actie === "termijn_betaald") {
      if (!uuid(body.termijn_id)) throw new Fout("Betaaltermijn niet gevonden", 404);
      const t = await ok(root.from("mtf_factuur_termijnen").select("*").eq("id", body.termijn_id).maybeSingle());
      if (!t) throw new Fout("Betaaltermijn niet gevonden", 404);
      const f = await factuur(t.factuur_id);
      if (f.status === "concept" || f.status === "geannuleerd") throw new Fout("Bij deze factuur kan geen betaling worden geboekt");
      if (body.betaald === false) {
        if (t.status !== "betaald") return antwoord(200, { ok: true, factuur: await compleet(f) });
        if (t.betaald_via !== "handmatig") throw new Fout("Deze termijn is online betaald en kan niet worden teruggezet");
        await ok(root.from("mtf_factuur_termijnen").update({ status: "open", betaald_op: null, betaald_via: null }).eq("id", t.id));
        await ok(root.from("mtf_facturen").update({ status: "open", updated_at: new Date().toISOString() }).eq("id", f.id).eq("status", "betaald"));
      } else await termijnBetaald(root, t.id, "handmatig", null, false);
      return antwoord(200, { ok: true, factuur: await compleet(await factuur(f.id)) });
    }

    if (actie === "annuleren") {
      const f = await factuur(body.id);
      if (f.status === "concept") throw new Fout("Een concept kun je verwijderen");
      const termijnen = await termijnenVan(f.id);
      if (termijnen.some((t: Elk) => t.status === "betaald")) throw new Fout("Op deze factuur is al betaald. Annuleren kan dan niet vanuit het beheer; regel de terugbetaling of een creditfactuur met je boekhouder.");
      const bij = await ok(root.from("mtf_facturen").update({ status: "geannuleerd", updated_at: new Date().toISOString() }).eq("id", f.id).eq("status", "open").select("*").maybeSingle());
      return antwoord(200, { ok: true, factuur: await compleet(bij || await factuur(f.id)) });
    }

    throw new Fout("Onbekende actie");
  } catch (e) {
    if (e instanceof Fout) return antwoord(e.status, { fout: e.message });
    console.error("mtf-facturen", e);
    return antwoord(500, { fout: "Er ging iets mis. Probeer het opnieuw." });
  }
});
