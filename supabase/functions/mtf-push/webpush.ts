// Web Push zonder externe pakketten: VAPID (RFC 8292) en versleuteling aes128gcm (RFC 8291/8188).
// Gebruikt alleen WebCrypto, zodat het in Deno (Supabase) draait.

const enc = new TextEncoder();
type Bytes = Uint8Array<ArrayBuffer>;
export function b64u(b: ArrayBuffer | Uint8Array): string {
  const a = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = ""; for (const x of a) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function unb64u(s: string): Bytes {
  const t = s.replace(/-/g, "+").replace(/_/g, "/"), bin = atob(t + "=".repeat((4 - t.length % 4) % 4));
  const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
  return a;
}
function plak(...delen: Uint8Array[]): Bytes {
  const uit = new Uint8Array(delen.reduce((n, d) => n + d.length, 0));
  let o = 0; for (const d of delen) { uit.set(d, o); o += d.length; }
  return uit;
}

export type Vapid = { publicKey: string; privateJwk: JsonWebKey };
export type Abonnement = { endpoint: string; p256dh: string; auth: string };

/* Nieuw sleutelpaar voor deze website. De publieke sleutel gaat naar de browser, de geheime blijft op de server. */
export async function maakVapid(): Promise<Vapid> {
  const paar = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]) as CryptoKeyPair;
  return {
    publicKey: b64u(await crypto.subtle.exportKey("raw", paar.publicKey)),
    privateJwk: await crypto.subtle.exportKey("jwk", paar.privateKey),
  };
}

async function vapidKop(endpoint: string, vapid: Vapid, onderwerp: string): Promise<string> {
  const sleutel = await crypto.subtle.importKey("jwk", vapid.privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const kop = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const inhoud = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: onderwerp })));
  const handtekening = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, sleutel, enc.encode(kop + "." + inhoud));
  return `vapid t=${kop}.${inhoud}.${b64u(handtekening)}, k=${vapid.publicKey}`;
}

async function hkdf(zout: Bytes, ikm: Bytes, info: Bytes, lengte: number): Promise<Bytes> {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: zout, info }, k, lengte * 8));
}

/* Versleutelt de melding voor één apparaat. */
export async function versleutel(abo: Abonnement, tekst: Uint8Array): Promise<Bytes> {
  const uaPubliek = unb64u(abo.p256dh), geheim = unb64u(abo.auth);
  if (uaPubliek.length !== 65 || uaPubliek[0] !== 4 || geheim.length < 16) throw new Error("Ongeldige sleutels van het apparaat");
  const eigen = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const asPubliek = new Uint8Array(await crypto.subtle.exportKey("raw", eigen.publicKey));
  const uaSleutel = await crypto.subtle.importKey("raw", uaPubliek, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const gedeeld = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaSleutel }, eigen.privateKey, 256));
  const ikm = await hkdf(geheim, gedeeld, plak(enc.encode("WebPush: info\0"), uaPubliek, asPubliek), 32);
  const zout = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(zout, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(zout, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cijfer = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, plak(tekst, new Uint8Array([2]))));
  const kop = new Uint8Array(21); kop.set(zout); new DataView(kop.buffer).setUint32(16, 4096); kop[20] = 65;
  return plak(kop, asPubliek, cijfer);
}

/* Verstuurt één melding. Geeft de HTTP-status van de pushdienst terug (201 = gelukt, 404/410 = abonnement bestaat niet meer). */
export async function verstuur(abo: Abonnement, melding: unknown, vapid: Vapid, opties: { onderwerp: string; ttl?: number; dringend?: boolean; tag?: string }): Promise<{ status: number; tekst: string }> {
  const body = await versleutel(abo, enc.encode(JSON.stringify(melding)));
  const headers: Record<string, string> = {
    Authorization: await vapidKop(abo.endpoint, vapid, opties.onderwerp),
    "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream",
    TTL: String(opties.ttl ?? 3600), Urgency: opties.dringend === false ? "normal" : "high",
  };
  const r = await fetch(abo.endpoint, { method: "POST", headers, body, signal: AbortSignal.timeout(10000) });
  return { status: r.status, tekst: r.ok ? "" : (await r.text().catch(() => "")).slice(0, 300) };
}
