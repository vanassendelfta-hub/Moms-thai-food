// Pushmeldingen voor het beheer en het bezorgportaal van Mom's Thai Food (webapp op het beginscherm, ook iPhone).
//
// Aanroepen (altijd POST met JSON, veld "actie"):
//  1. Medewerker (eigen login): status, aanmelden, voorkeuren, afmelden, test
//  2. Server (servicesleutel):  verwerk  -> stuurt de wachtrij mtf_push_outbox uit
//                               tik      -> verwerk + controle op nieuwe mail in de inbox (elke 2 minuten via cron)
//
// Wie krijgt wat: per soort melding is een recht nodig (zie SOORTEN). De eigenaar krijgt alles van beide vestigingen.
// Het sleutelpaar van de website (VAPID) wordt bij het eerste gebruik gemaakt en staat in mtf_push_config.
// verify_jwt staat uit; deze functie controleert zelf wie er aanklopt.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { maakVapid, verstuur, type Vapid } from "./webpush.ts";

const SCHEMAS: Record<string, string> = { "spijkenisse": "public", "oud-beijerland": "mtf_ob" };
const NAMEN: Record<string, string> = { "spijkenisse": "Spijkenisse", "oud-beijerland": "Oud-Beijerland" };
const ONDERWERP = "mailto:info@momsthaifood.nl";
/* Soort melding -> uitleg voor het instelscherm, wie hem mag krijgen en welke pagina opent bij aantikken. */
const SOORTEN: { id: string; naam: string; uitleg: string; pad: string }[] = [
  { id: "bestelling", naam: "Nieuwe bestellingen", uitleg: "Zodra een klant een bestelling plaatst.", pad: "admin" },
  { id: "betaling", naam: "Online betalingen", uitleg: "Betaling ontvangen of mislukt.", pad: "admin" },
  { id: "annulering", naam: "Annuleringen", uitleg: "Een bestelling is geannuleerd.", pad: "admin" },
  { id: "bezorging", naam: "Bezorging", uitleg: "Bezorger is vertrokken of heeft afgeleverd.", pad: "admin" },
  { id: "inbox", naam: "Nieuwe e-mail", uitleg: "Nieuwe mail in de inbox van info@momsthaifood.nl.", pad: "admin" },
  { id: "voorraad", naam: "Voorraad laag", uitleg: "Een artikel komt op of onder de minimumvoorraad.", pad: "admin" },
  { id: "taak", naam: "Taken voor jou", uitleg: "Er is een taak aan jou toegewezen.", pad: "admin" },
  { id: "rit", naam: "Jouw bezorgritten", uitleg: "Rit toegewezen, bestelling staat klaar of rit vervallen.", pad: "bezorger" },
];
const PUSHDIENSTEN = /(^|\.)(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/i;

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
const scoped = (root: Elk, schema: string) => schema === "public" ? root : root.schema(schema);

/* Zelfde controle als de mailfuncties: de servicesleutel uit de omgeving, of een oudere geldige servicesleutel. */
async function isServer(token: string) {
  if (!token || token.length > 5000) return false;
  if (token === Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")) return true;
  try {
    const r = await fetch(Deno.env.get("SUPABASE_URL") + "/rest/v1/mtf_locations?select=slug&limit=1", { headers: { apikey: token, Authorization: "Bearer " + token }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) return false;
    const d = await r.json();
    return Array.isArray(d) && d.length === 1 && Object.hasOwn(SCHEMAS, d[0].slug);
  } catch { return false; }
}

async function vapidSleutels(root: Elk): Promise<Vapid> {
  let rij = await ok(root.from("mtf_push_config").select("value").eq("key", "vapid").maybeSingle());
  if (!rij) {
    // Eerste gebruik: maak het sleutelpaar. Bij twee gelijktijdige aanroepen wint de eerste.
    await root.from("mtf_push_config").upsert({ key: "vapid", value: await maakVapid() }, { onConflict: "key", ignoreDuplicates: true });
    rij = await ok(root.from("mtf_push_config").select("value").eq("key", "vapid").maybeSingle());
  }
  if (!rij?.value?.publicKey) throw new Fout("Pushmeldingen zijn nog niet ingesteld op de server.", 500);
  return rij.value as Vapid;
}

/* Alle medewerkers van beide vestigingen, per persoon. */
async function personeel(root: Elk) {
  const leden: Record<string, Record<string, Elk>> = {};
  for (const [slug, schema] of Object.entries(SCHEMAS)) {
    for (const s of await ok(scoped(root, schema).from("mtf_staff").select("user_id,owner,active,permissions,driver")))
      if (s.user_id) (leden[s.user_id] ??= {})[slug] = s;
  }
  return leden;
}
/* Mag deze persoon dit soort melding van deze vestiging krijgen? */
function mag(lid: Record<string, Elk> | undefined, soort: string, slug: string | null) {
  if (!lid) return false;
  const eigenaar = !!(lid["spijkenisse"]?.owner && lid["spijkenisse"]?.active);
  const hier = slug ? [lid[slug]] : Object.values(lid);
  const actief = hier.filter((s) => s?.active);
  const recht = (r: string) => eigenaar || actief.some((s) => s.owner || s.permissions?.[r]);
  switch (soort) {
    case "bestelling": case "annulering": case "bezorging": return recht("orders");
    case "betaling": return recht("orders") || recht("payments");
    case "voorraad": return recht("warehouse");
    case "inbox": return eigenaar;
    case "taak": return eigenaar || actief.length > 0;
    case "rit": return eigenaar || actief.some((s) => s.driver);
    default: return false;
  }
}

/* Stuurt één melding naar een lijst apparaten en ruimt verlopen aanmeldingen op. */
async function stuurNaar(root: Elk, vapid: Vapid, abos: Elk[], melding: Elk, dringend = true) {
  let gelukt = 0, mislukt = 0;
  await Promise.all(abos.map(async (a) => {
    try {
      const r = await verstuur({ endpoint: a.endpoint, p256dh: a.p256dh, auth: a.auth }, melding, vapid, { onderwerp: ONDERWERP, ttl: 3600, dringend });
      if (r.status >= 200 && r.status < 300) { gelukt++; await root.from("mtf_push_subscriptions").update({ last_ok_at: new Date().toISOString(), fails: 0 }).eq("id", a.id); }
      else if (r.status === 404 || r.status === 410) { mislukt++; await root.from("mtf_push_subscriptions").delete().eq("id", a.id); }
      else { mislukt++; console.warn("push", r.status, r.tekst); await root.from("mtf_push_subscriptions").update({ fails: (a.fails ?? 0) + 1 }).eq("id", a.id); }
    } catch (e) { mislukt++; console.warn("push fout", String(e)); }
  }));
  return { gelukt, mislukt };
}

async function verwerk(root: Elk) {
  const rijen: Elk[] = await ok(root.rpc("mtf_push_claim", { p_max: 40 }));
  if (!rijen.length) return { verwerkt: 0 };
  const [abos, leden, vapid] = await Promise.all([ok(root.from("mtf_push_subscriptions").select("*")), personeel(root), vapidSleutels(root)]);
  for (const m of rijen) {
    try {
      const soort = SOORTEN.find((s) => s.id === m.category);
      const doel = !soort ? [] : abos.filter((a: Elk) => a.prefs?.[m.category] === true && (!m.user_id || a.user_id === m.user_id) && mag(leden[a.user_id], m.category, m.location));
      if (!doel.length) { await root.from("mtf_push_outbox").update({ status: "geen", sent_at: new Date().toISOString() }).eq("id", m.id); continue; }
      const titel = m.location === "oud-beijerland" ? `${m.title} (${NAMEN[m.location]})` : m.title;
      const uit = await stuurNaar(root, vapid, doel, { title: titel, body: m.body, tag: m.tag || "mtf-" + m.id, pad: soort!.pad }, !["voorraad", "taak"].includes(m.category));
      // Niets afgeleverd en nog een poging over: terug in de wachtrij, het vangnet (cron) probeert het opnieuw.
      const opnieuw = uit.gelukt === 0 && m.attempts < 3;
      await root.from("mtf_push_outbox").update({ status: opnieuw ? "pending" : uit.gelukt ? "sent" : "mislukt", sent_at: uit.gelukt ? new Date().toISOString() : null, result: uit }).eq("id", m.id);
    } catch (e) {
      console.error("push verwerken", m.id, String(e));
      await root.from("mtf_push_outbox").update({ status: m.attempts < 3 ? "pending" : "mislukt", result: { fout: String(e).slice(0, 300) } }).eq("id", m.id);
    }
  }
  return { verwerkt: rijen.length };
}

/* Nieuwe mail in de inbox: vraagt de functie mtf-inbox naar ongelezen mails en meldt alleen wat nog niet gemeld is. */
async function inboxControle(root: Elk) {
  const abos: Elk[] = await ok(root.from("mtf_push_subscriptions").select("user_id,prefs"));
  if (!abos.some((a) => a.prefs?.inbox === true)) return { inbox: "uit" };
  const stand = (await ok(root.from("mtf_push_config").select("value").eq("key", "inbox").maybeSingle()))?.value ?? null;
  const r = await fetch(Deno.env.get("SUPABASE_URL") + "/functions/v1/mtf-inbox", {
    method: "POST", signal: AbortSignal.timeout(25000),
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") },
    body: JSON.stringify({ actie: "push_nieuw", na: stand?.uid ?? null, geldig: stand?.geldig ?? null }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.ok) return { inbox: "fout", reden: d.fout ?? r.status };
  if (d.ingesteld === false) return { inbox: "niet gekoppeld" };
  const eerste = !stand || stand.geldig !== d.geldig;   // eerste keer (of mailbox opnieuw opgebouwd): alleen het beginpunt vastleggen
  await root.from("mtf_push_config").upsert({ key: "inbox", value: { uid: d.hoogste ?? 0, geldig: d.geldig ?? null }, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (eerste) return { inbox: "beginpunt", uid: d.hoogste };
  const nieuw: Elk[] = (d.berichten ?? []).slice(0, 5);
  for (const b of nieuw)
    await root.from("mtf_push_outbox").insert({ location: "spijkenisse", category: "inbox", title: ("Nieuwe mail van " + (b.van || "onbekend")).slice(0, 120), body: String(b.onderwerp || "(geen onderwerp)").slice(0, 300), tag: "inbox-" + b.uid });
  return { inbox: nieuw.length };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return antwoord(405, { fout: "Niet toegestaan" });
  const root = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  try {
    let body: Elk;
    try { body = await req.json(); } catch { throw new Fout("Ongeldig verzoek"); }
    const actie = String(body?.actie ?? "");
    const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");

    /* ---------- Server ---------- */
    if (actie === "verwerk" || actie === "tik") {
      if (!await isServer(token)) throw new Fout("Niet toegestaan", 401);
      let inbox: Elk = null;
      if (actie === "tik") {
        try { inbox = await inboxControle(root); } catch (e) { inbox = { inbox: "fout", reden: String(e).slice(0, 200) }; }
        // Oude regels uit de wachtrij opruimen.
        await root.from("mtf_push_outbox").delete().lt("created_at", new Date(Date.now() - 14 * 86400000).toISOString());
      }
      return antwoord(200, { ok: true, ...(await verwerk(root)), ...(inbox ?? {}) });
    }

    /* ---------- Ingelogde medewerkers ---------- */
    if (!token) throw new Fout("Log in om verder te gaan.", 401);
    const { data: u, error: ue } = await root.auth.getUser(token);
    if (ue || !u?.user) throw new Fout("Sessie verlopen. Log opnieuw in.", 401);
    const uid = u.user.id;
    const lid = (await personeel(root))[uid];
    if (!lid || !Object.values(lid).some((s) => s?.active)) throw new Fout("Dit account heeft geen toegang.", 403);
    const soorten = SOORTEN.filter((s) => mag(lid, s.id, null)).map(({ id, naam, uitleg }) => ({ id, naam, uitleg }));
    const schoon = (p: Elk) => Object.fromEntries(soorten.map((s) => [s.id, p?.[s.id] === true]));
    const endpoint = typeof body.endpoint === "string" ? body.endpoint : (typeof body.abonnement?.endpoint === "string" ? body.abonnement.endpoint : "");
    const eigen = async () => endpoint ? await ok(root.from("mtf_push_subscriptions").select("*").eq("endpoint", endpoint).eq("user_id", uid).maybeSingle()) : null;

    if (actie === "status") {
      const a = await eigen();
      return antwoord(200, { ok: true, sleutel: (await vapidSleutels(root)).publicKey, soorten, aan: !!a, prefs: a ? schoon(a.prefs) : null });
    }
    if (actie === "aanmelden") {
      const abo = body.abonnement, k = abo?.keys;
      let host = ""; try { const x = new URL(endpoint); if (x.protocol === "https:") host = x.hostname; } catch { /* ongeldig */ }
      if (!host || !PUSHDIENSTEN.test(host) || endpoint.length > 2000) throw new Fout("Dit apparaat wordt niet ondersteund voor pushmeldingen.");
      if (typeof k?.p256dh !== "string" || typeof k?.auth !== "string" || k.p256dh.length > 200 || k.auth.length > 100) throw new Fout("Aanmelden mislukt. Probeer het opnieuw.");
      // Standaard staat alles aan waar deze persoon recht op heeft, tenzij de app zelf een keuze meestuurt.
      const prefs = body.prefs && typeof body.prefs === "object" ? schoon(body.prefs) : Object.fromEntries(soorten.map((s) => [s.id, true]));
      await ok(root.from("mtf_push_subscriptions").upsert({ user_id: uid, endpoint, p256dh: k.p256dh, auth: k.auth, prefs, device: String(body.apparaat ?? "").slice(0, 200), updated_at: new Date().toISOString(), fails: 0 }, { onConflict: "endpoint" }));
      return antwoord(200, { ok: true, aan: true, prefs, soorten });
    }
    if (actie === "voorkeuren") {
      const a = await eigen(); if (!a) throw new Fout("Zet eerst de meldingen aan op dit apparaat.", 404);
      const prefs = schoon(body.prefs);
      await ok(root.from("mtf_push_subscriptions").update({ prefs, updated_at: new Date().toISOString() }).eq("id", a.id));
      return antwoord(200, { ok: true, aan: true, prefs });
    }
    if (actie === "afmelden") {
      if (endpoint) await ok(root.from("mtf_push_subscriptions").delete().eq("endpoint", endpoint).eq("user_id", uid));
      return antwoord(200, { ok: true, aan: false });
    }
    if (actie === "test") {
      const a = await eigen(); if (!a) throw new Fout("Zet eerst de meldingen aan op dit apparaat.", 404);
      const uit = await stuurNaar(root, await vapidSleutels(root), [a], { title: "Testmelding Mom's Thai Food", body: "Gelukt! Zo komen meldingen op dit apparaat binnen.", tag: "mtf-test", pad: body.pad === "bezorger" ? "bezorger" : "admin" });
      if (!uit.gelukt) throw new Fout("De testmelding kon niet worden verstuurd. Zet de meldingen uit en weer aan en probeer het opnieuw.", 502);
      return antwoord(200, { ok: true });
    }
    throw new Fout("Onbekende actie");
  } catch (e) {
    if (e instanceof Fout) return antwoord(e.status, { fout: e.message });
    console.error("mtf-push", e);
    return antwoord(500, { fout: "Er ging iets mis. Probeer het opnieuw." });
  }
});
