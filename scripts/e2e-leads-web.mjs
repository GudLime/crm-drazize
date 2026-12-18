/**
 * 073 — Self-test de los leads de la web y el archivo para Google Ads.
 *
 * Hace de sitio (manda contactos como el formulario de la web, desde el origen
 * permitido y desde otro), de Meta (el webhook con el mensaje que abre la web)
 * y de recepción (avanza las etapas, carga un turno de una llamada). Al final
 * lee el archivo como lo lee Google Ads, con usuario y contraseña.
 *
 * Uso: app corriendo con LEADS_WEB=on, TURNOS=on, WA_MOCK_ENABLED=true y un
 * CLIENTE_CONFIG de consultorio, con la BD migrada. Para el lector del
 * consultorio, la app apunta la IA a un proveedor falso que levanta esta
 * prueba en :4598 (OPENROUTER_BASE_URL=http://localhost:4598):
 *   node --env-file=.env scripts/e2e-leads-web.mjs
 * Sale con 1 si algo falla. Borra lo que crea.
 */
import { createCipheriv, createHmac, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import postgres from "postgres";

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const VT = process.env.META_WEBHOOK_VERIFY_TOKEN ?? "";
const APP_SECRET = process.env.META_APP_SECRET ?? "";
const PASSWORD = process.env.E2E_PASSWORD ?? "prueba-prueba-123";
const SITIO = "https://drazize.com.ar";
// Solo letras: el código y el nombre de prueba se leen como los de una persona.
const RUN = Date.now().toString(36).toUpperCase().slice(-5).replace(/\d/g, (d) => "QRSTUVWXYZ"[Number(d)]);
const ZONA = "America/Argentina/Buenos_Aires";
const ETAPAS = ["recibido", "conoce_informacion", "visito", "reservo", "compro"];
let fallas = 0;
const ok = (nombre, cond, detalle = "") => {
  console.log(`${cond ? "✓" : "✗"} ${nombre}${cond || !detalle ? "" : ` — ${detalle}`}`);
  if (!cond) fallas++;
};
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
async function hasta(fn, ms = 15000) {
  const fin = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > fin) return v;
    await espera(300);
  }
}

let cookie = "";
async function api(ruta, { method = "GET", body, headers = {} } = {}) {
  const res = await fetch(`${BASE}${ruta}`, {
    method,
    headers: { "content-type": "application/json", origin: BASE, ...(cookie ? { cookie } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.getSetCookie?.() ?? [];
  if (set.length) cookie = set.map((c) => c.split(";")[0]).join("; ");
  const texto = await res.text();
  let json = null;
  try {
    json = JSON.parse(texto);
  } catch {}
  return { status: res.status, json, texto };
}

/** Como lo manda el formulario: text/plain, sin cookies, desde el sitio. */
async function desdeLaWeb(endpoint, cuerpo, origen = SITIO) {
  const res = await fetch(endpoint, {
    method: "POST",
    // Cada envío desde otra IP, como gente distinta: el límite por IP es del sitio.
    headers: { "content-type": "text/plain;charset=utf-8", origin: origen, "x-forwarded-for": `10.73.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` },
    body: JSON.stringify(cuerpo),
  });
  return res.status;
}

function cuerpoWa({ pn, from, name, text, wamid }) {
  return JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA-073",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "5491100000000", phone_number_id: pn },
              contacts: [{ profile: { name }, wa_id: from }],
              messages: [{ from, id: wamid, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }],
            },
          },
        ],
      },
    ],
  });
}
async function postWa(cuerpo) {
  const firma = APP_SECRET ? `sha256=${createHmac("sha256", APP_SECRET).update(cuerpo).digest("hex")}` : undefined;
  const res = await fetch(`${BASE}/api/webhooks/wa/${VT}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(firma ? { "x-hub-signature-256": firma } : {}) },
    body: cuerpo,
  });
  return res.status;
}

const hoyBA = () => new Intl.DateTimeFormat("en-CA", { timeZone: ZONA }).format(new Date());
function habil(desde) {
  const d = new Date(`${hoyBA()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + desde);
  while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
/** El día 1 del mes pasado. */
function mesPasado() {
  const d = new Date(`${hoyBA()}T12:00:00Z`);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - 1);
  return d.toISOString().slice(0, 10);
}
const utc = (fecha, hora) => {
  const [h, m] = hora.split(":").map(Number);
  const d = new Date(`${fecha}T00:00:00Z`);
  d.setUTCHours(h + 3, m);
  return d.toISOString();
};

// Un proveedor de IA falso para el lector del consultorio: «Quedamos el
// DD/MM a las HH:MM con <doctor>» es un turno confirmado. Lo demás, nada.
const iaFalsa = createServer((req, res) => {
  let cuerpo = "";
  req.on("data", (c) => (cuerpo += c));
  req.on("end", () => {
    const mensajes = JSON.parse(cuerpo || "{}").messages ?? [];
    const system = mensajes.find((m) => m.role === "system")?.content ?? "";
    const user = mensajes.filter((m) => m.role === "user").at(-1)?.content ?? "";
    let content = JSON.stringify({ etapa: null, fecha: null, hora: null, doctor: null, primeraVez: null });
    if (system.includes("para saber en qué quedó el turno")) {
      const anio = /de (\d{4})/.exec(system)?.[1];
      const nombres = (/Profesionales: (.+?)\.(?: En los chats|$)/m.exec(system)?.[1] ?? "").split(", ");
      const nuestro = user.split("\n").filter((l) => l.includes("Consultorio:")).map((l) => l.replace(/^\[[^\]]*\]/, "")).join("\n");
      const f = /(\d{1,2})\/(\d{1,2})/.exec(nuestro);
      const h = /(\d{1,2}):(\d{2})/.exec(nuestro);
      if (/quedamos/i.test(nuestro) && f && h) {
        content = JSON.stringify({
          etapa: "confirmado",
          fecha: `${anio}-${f[2].padStart(2, "0")}-${f[1].padStart(2, "0")}`,
          hora: `${h[1].padStart(2, "0")}:${h[2]}`,
          doctor: nombres.find((n) => nuestro.includes(n)) ?? null,
          primeraVez: true,
        });
      }
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "ia-falsa", choices: [{ index: 0, message: { role: "assistant", content } }] }));
  });
});
await new Promise((r) => iaFalsa.listen(4598, r));

const sql = postgres(process.env.DATABASE_URL, { max: 1, onnotice: () => {} });
const refs = [];
const nombres = [];
const contactosExtra = [];
let conectoWa = false;
let org = "";

try {
  [{ id: org }] = await sql`select id from organization order by created_at limit 1`;
  const [duena] = await sql`select u.email from member m join "user" u on u.id = m.user_id where m.organization_id = ${org} order by m.created_at limit 1`;
  let r = await api("/api/auth/sign-in/email", { method: "POST", body: { email: duena.email, password: PASSWORD } });
  ok("entra la dueña", r.status === 200, JSON.stringify(r.json));

  // --- Ajustes ---
  r = await api("/api/leads-web/ajustes");
  ok("Ajustes → Google Ads existe con la bandera", r.status === 200, String(r.status));
  const ajustesPrevios = r.json;
  const endpoint = r.json.endpointWeb;
  ok("la dirección para la web trae la clave", /\/api\/leads-web\/[\w-]{16,}$/.test(endpoint), endpoint);
  r = await api("/api/leads-web/ajustes", { method: "PUT", body: { sitios: SITIO, googleActivo: true } });
  ok("guarda el sitio y publica el archivo", r.status === 200);
  const nombresConv = Object.fromEntries((await api("/api/leads-web/ajustes")).json.conversiones.map((c) => [c.etapa, c.nombre]));
  ok("nombres por defecto con las etapas del consultorio", nombresConv.reservo?.endsWith("(CRM)") && nombresConv.recibido?.endsWith("(CRM)"), JSON.stringify(nombresConv));

  // --- La web manda contactos ---
  const lead = (n, extra = {}) => {
    const ref = `EZ-${RUN}${n}`;
    refs.push(ref);
    return { id: ref, nombre: `Web${n}`, apellido: `Prueba ${RUN}`, canal: "WhatsApp", motivo: "Columna lumbar", boton: "zona:lumbar", ms: 5000, hp: "", ...extra };
  };
  const conAnuncio = { origen: "Anuncio Google", keyword: "dolor lumbar especialista", campana: "GL_CONV_Columna_Recoleta" };
  const A = lead("A", { ...conAnuncio, click_id: `gclid:GCLID-A-${RUN}` });
  const B = lead("B", { ...conAnuncio, click_id: `gclid:GCLID-B-${RUN}` });
  const C = lead("C", { canal: "Llamada · '+54 11 3857-9239", ...conAnuncio, click_id: `gclid:GCLID-C-${RUN}` });
  const D = lead("D", { origen: "Perfil de Empresa (Maps)", campana: "perfil_empresa" });
  ok("otro sitio no puede mandar", (await desdeLaWeb(endpoint, A, "https://otro.com")) === 403);
  ok("una clave inventada no existe", (await desdeLaWeb(`${BASE}/api/leads-web/clave-inventada-123456`, A)) === 404);
  ok("entra el contacto del anuncio", (await desdeLaWeb(endpoint, A)) === 201);
  ok("el mismo código otra vez no duplica", (await desdeLaWeb(endpoint, A)) === 200);
  ok("entra el segundo", (await desdeLaWeb(endpoint, B)) === 201);
  ok("entra el que eligió llamar", (await desdeLaWeb(endpoint, C)) === 201);
  ok("entra el de Maps (sin clic)", (await desdeLaWeb(endpoint, D)) === 201);
  const trampa = lead("T", { hp: "http://spam" });
  ok("la trampa para bots no guarda", (await desdeLaWeb(endpoint, trampa)) === 204);
  ok("un cuerpo roto se rechaza", (await desdeLaWeb(endpoint, { nombre: "" })) === 422);
  const filas = await sql`select ref, origen, gclid, canal from lead_web where organization_id = ${org} and ref in ${sql(refs)}`;
  const por = Object.fromEntries(filas.map((f) => [f.ref, f]));
  ok("guarda 4 (no el bot)", filas.length === 4, String(filas.length));
  ok("el del anuncio queda en Google Ads con su gclid", por[A.id]?.origen === "Google Ads" && por[A.id]?.gclid === `GCLID-A-${RUN}`, JSON.stringify(por[A.id]));
  ok("el de Maps queda en Google Maps (o Google o Página Web si no existe)", ["Google Maps", "Google", "Página Web"].includes(por[D.id]?.origen), JSON.stringify(por[D.id]));
  ok("la llamada queda como llamada", por[C.id]?.canal === "llamada");

  // --- WhatsApp: los mensajes que abre la web ---
  let [cred] = await sql`select phone_number_id from meta_credentials where organization_id = ${org} limit 1`;
  if (!cred) {
    // Sin número conectado: uno de prueba directo en la base (con la app en
    // producción el wa-mock no existe). Solo hace falta para enrutar el webhook.
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", Buffer.from(process.env.ENCRYPTION_KEY, "base64"), iv);
    const cifrado = Buffer.concat([c.update("tok-073", "utf8"), c.final()]);
    await sql`insert into meta_credentials (id, organization_id, waba_id, phone_number_id, token_cipher, token_iv, token_tag, status)
      values (${`mc_073${RUN}`}, ${org}, 'WABA-073', ${`PN-073-${RUN}`}, ${cifrado.toString("base64")}, ${iv.toString("base64")}, ${c.getAuthTag().toString("base64")}, 'connected')`;
    conectoWa = true;
    [cred] = await sql`select phone_number_id from meta_credentials where organization_id = ${org} limit 1`;
  }
  const pn = cred.phone_number_id;
  let k = 0;
  let ultimoFrom = "";
  async function escribe(nombre, texto, mismoFrom = null) {
    k++;
    nombres.push(nombre);
    const from = mismoFrom ?? `54911${String(Date.now()).slice(-5)}${k}`;
    ultimoFrom = from;
    const st = await postWa(cuerpoWa({ pn, from, name: nombre, text: texto, wamid: `wamid.073.${RUN}.${k}` }));
    const contacto = await hasta(async () => (await sql`select id from contact where organization_id = ${org} and name = ${nombre}`)[0]);
    return { st, contactId: contacto?.id };
  }
  const opDe = async (contactId) => (await sql`select id, estado, origen from oportunidad where contact_id = ${contactId} order by created_at desc limit 1`)[0];
  const leadDe = async (ref) => (await sql`select * from lead_web where organization_id = ${org} and ref = ${ref}`)[0];
  const etapasDe = async (ref) =>
    (await sql`select c.etapa, c.valor_centavos, c.ocurrio_at from lead_web_conversion c join lead_web l on l.id = c.lead_web_id where l.ref = ${ref}`).sort(
      (a, b) => ETAPAS.indexOf(a.etapa) - ETAPAS.indexOf(b.etapa)
    );

  const nA = `Web A ${RUN}`;
  const wa1 = await escribe(nA, `Hola, soy WebA Prueba ${RUN}, vengo de la página web (ref. ${A.id}). Quiero consultar por un turno en el consultorio del Dr. Azize. Motivo: columna lumbar.`);
  ok("el webhook entra", wa1.st === 200);
  const lA = await hasta(async () => {
    const l = await leadDe(A.id);
    return l?.contact_id ? l : null;
  });
  ok("el chat queda atado por el código", lA?.vinculo === "codigo" && lA?.contact_id === wa1.contactId, JSON.stringify(lA));
  const opA = await opDe(wa1.contactId);
  ok("la oportunidad toma el origen Google Ads", opA?.origen === "Google Ads", JSON.stringify(opA));
  ok("queda Recibido como conversión", (await etapasDe(A.id)).map((e) => e.etapa).join() === "recibido");

  // Sin código: lo encuentra por el nombre del «Hola, soy …».
  const nB = `Web B ${RUN}`;
  const wa2 = await escribe(nB, `Hola, soy WebB Prueba ${RUN}, vengo de la página web. Quiero consultar por un turno en el consultorio del Dr. Azize. Motivo: `);
  const lB = await hasta(async () => {
    const l = await leadDe(B.id);
    return l?.contact_id ? l : null;
  });
  ok("sin código, lo ata por nombre y hora", lB?.vinculo === "nombre" && lB?.contact_id === wa2.contactId, JSON.stringify(lB));

  // Sin código, dos registros con el mismo nombre (uno de hace 20 h): el más
  // cercano en hora. Mayúsculas, tildes y un segundo nombre no lo confunden.
  const J1 = lead("J", { nombre: "Mónica", apellido: `Ñandú ${RUN}`, origen: "Directo" });
  const J2 = lead("K", { nombre: "MONICA", apellido: `ñandu ${RUN}`, ...conAnuncio, click_id: `gclid:GCLID-K-${RUN}` });
  ok("entran dos registros con el mismo nombre", (await desdeLaWeb(endpoint, J1)) === 201 && (await desdeLaWeb(endpoint, J2)) === 201);
  await sql`update lead_web set created_at = now() - interval '20 hours' where organization_id = ${org} and ref = ${J1.id}`;
  const nJ = `Web J ${RUN}`;
  const waJ = await escribe(nJ, `Hola, soy monica Beatriz NANDU ${RUN}, vengo de la página web. Quiero consultar por un turno en el consultorio del Dr. Azize. Motivo: `);
  const lJ2 = await hasta(async () => {
    const l = await leadDe(J2.id);
    return l?.contact_id ? l : null;
  });
  ok("sin código y con el nombre repetido: el registro más cercano en hora", lJ2?.contact_id === waJ.contactId, JSON.stringify({ k: lJ2?.contact_id, contacto: waJ.contactId }));
  ok("el de hace 20 h queda libre", !(await leadDe(J1.id))?.contact_id);
  ok("y la oportunidad toma Google Ads", (await opDe(waJ.contactId))?.origen === "Google Ads");

  // Un registro de hace más de 24 h ya no se ata.
  const L = lead("L", { nombre: "Ruperto", apellido: `Viejo ${RUN}`, origen: "Directo" });
  await desdeLaWeb(endpoint, L);
  await sql`update lead_web set created_at = now() - interval '25 hours' where organization_id = ${org} and ref = ${L.id}`;
  const nL = `Web L ${RUN}`;
  const waL = await escribe(nL, `Hola, soy Ruperto Viejo ${RUN}, vengo de la página web. Quiero consultar por un turno.`);
  await espera(1500);
  ok("un registro de hace más de 24 h no se ata", !(await leadDe(L.id))?.contact_id && Boolean(waL.contactId));

  // Solo wbraid (clic desde iOS): también entra y va al archivo en su columna.
  const M = lead("M", { nombre: "Wenceslao", apellido: `Braid ${RUN}`, ...conAnuncio, click_id: `wbraid:WB-M-${RUN}` });
  ok("entra un registro con solo wbraid", (await desdeLaWeb(endpoint, M)) === 201);
  const waM = await escribe(`Web M ${RUN}`, `Hola, soy Wenceslao Braid ${RUN}, vengo de la página web. Quiero consultar por un turno.`);
  await hasta(async () => (await leadDe(M.id))?.contact_id);
  ok("se ata y toma Google Ads", (await opDe(waM.contactId))?.origen === "Google Ads");

  // De la web pero sin registro: al menos Página Web.
  const nE = `Web E ${RUN}`;
  const wa3 = await escribe(nE, "Hola, soy Alguien Sinregistro, vengo de la página web. Quiero consultar por un turno.");
  const opE = await hasta(async () => {
    const o = await opDe(wa3.contactId);
    return o?.origen ? o : null;
  });
  ok("de la web sin registro: origen Página Web", opE?.origen === "Página Web", JSON.stringify(opE));

  // Choque de orígenes: ya estaba en Página Web y vuelve con el código de un clic de anuncio → Google Ads.
  const fromE = ultimoFrom;
  const G = lead("G", { ...conAnuncio, click_id: `gclid:GCLID-G-${RUN}` });
  ok("entra un registro nuevo con clic", (await desdeLaWeb(endpoint, G)) === 201);
  await escribe(nE, `Hola, soy WebG Prueba ${RUN}, vengo de la página web (ref. ${G.id}). Quiero consultar por un turno.`, fromE);
  const opE2 = await hasta(async () => {
    const o = await opDe(wa3.contactId);
    return o?.origen === "Google Ads" ? o : null;
  });
  ok("en un choque gana Google Ads (pisa Página Web)", opE2?.origen === "Google Ads", JSON.stringify(await opDe(wa3.contactId)));

  // El mismo código otra vez, ahora con clic: el registro pasa a Google Ads.
  const H = lead("H", { origen: "Directo" });
  await desdeLaWeb(endpoint, H);
  await desdeLaWeb(endpoint, { ...H, ...conAnuncio, click_id: `gclid:GCLID-H-${RUN}` });
  const lH = await leadDe(H.id);
  ok("el mismo código con clic después: queda Google Ads con su gclid", lH?.origen === "Google Ads" && lH?.gclid === `GCLID-H-${RUN}`, JSON.stringify({ o: lH?.origen, g: lH?.gclid }));

  // Un chat cualquiera no toca nada.
  const nF = `Web F ${RUN}`;
  const wa4 = await escribe(nF, "Hola, quería saber el precio de la consulta");
  await espera(1500);
  ok("un chat que no viene de la web queda sin origen", !(await opDe(wa4.contactId))?.origen);

  // El registro llega DESPUÉS del mensaje (el celular frenó el envío al abrir
  // WhatsApp): queda en Página Web y, al llegar el registro, pasa a Google Ads.
  const N = lead("N", { nombre: "Tardía", apellido: `Merlo ${RUN}`, ...conAnuncio, click_id: `gclid:GCLID-N-${RUN}` });
  const nN = `Web N ${RUN}`;
  const waN = await escribe(nN, `Hola, soy Tardía Merlo ${RUN}, vengo de la página web. Quiero consultar por un turno. Motivo: el ciático de mi papá`);
  const fromN = ultimoFrom;
  await hasta(async () => (await opDe(waN.contactId))?.origen);
  ok("antes del registro, Página Web", (await opDe(waN.contactId))?.origen === "Página Web", JSON.stringify(await opDe(waN.contactId)));
  ok("el registro llega después del mensaje", (await desdeLaWeb(endpoint, N)) === 201);
  const lN = await leadDe(N.id);
  ok("lo ata al llegar", lN?.contact_id === waN.contactId && lN?.vinculo === "nombre", JSON.stringify({ c: lN?.contact_id, v: lN?.vinculo }));
  ok("y la oportunidad pasa a Google Ads", (await opDe(waN.contactId))?.origen === "Google Ads", JSON.stringify(await opDe(waN.contactId)));

  // Vuelve meses después a pedir otro turno: la oportunidad nueva también es Google Ads.
  const opN = await opDe(waN.contactId);
  await sql`update oportunidad set estado = 'perdido', cerrada_at = now(), updated_at = now() where id = ${opN.id}`;
  await escribe(nN, "Hola, quería pedir otro turno", fromN);
  const opN2 = await hasta(async () => {
    const o = await opDe(waN.contactId);
    return o && o.id !== opN.id ? o : null;
  });
  ok("vuelve: se abre una oportunidad nueva", Boolean(opN2), JSON.stringify(opN2));
  ok("y nace en Google Ads", (await hasta(async () => ((await opDe(waN.contactId))?.origen === "Google Ads" ? true : null))) === true, JSON.stringify(await opDe(waN.contactId)));

  // Coexistencia: el chat que abrió la web antes de conectar el número entra
  // como historia. Se guarda con su fecha, la bienvenida automática de la app
  // queda como saliente y el registro se ata igual.
  const P = lead("P", { nombre: "Historia", apellido: `Previa ${RUN}`, ...conAnuncio, click_id: `gclid:GCLID-P-${RUN}` });
  ok("entra un registro antes de conectar el número", (await desdeLaWeb(endpoint, P)) === 201);
  await sql`update lead_web set created_at = now() - interval '3 hours' where organization_id = ${org} and ref = ${P.id}`;
  const fromP = `54911${String(Date.now()).slice(-6)}9`;
  const tsP = Math.floor(Date.now() / 1000) - 3 * 3600 + 60;
  const historia = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "WABA-073",
        changes: [
          {
            field: "history",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "5491100000000", phone_number_id: pn },
              history: [
                {
                  metadata: { phase: 0, chunk_order: 1, progress: 100 },
                  threads: [
                    {
                      id: fromP,
                      messages: [
                        { from: fromP, id: `wamid.073h.${RUN}.1`, timestamp: String(tsP), type: "text", text: { body: `Hola, soy Historia Previa ${RUN}, vengo de la página web. Quiero consultar por un turno.` } },
                        { from: "5491100000000", id: `wamid.073h.${RUN}.2`, timestamp: String(tsP + 2), type: "text", text: { body: "Gracias por comunicarse con el consultorio" } },
                      ],
                    },
                  ],
                },
              ],
            },
          },
        ],
      },
    ],
  });
  ok("el webhook de la historia entra", (await postWa(historia)) === 200);
  const lP = await hasta(async () => {
    const l = await leadDe(P.id);
    return l?.contact_id ? l : null;
  });
  if (lP?.contact_id) contactosExtra.push(lP.contact_id);
  ok("la historia se ata a su registro", Boolean(lP?.contact_id), JSON.stringify({ c: lP?.contact_id }));
  const [convP] = lP ? await sql`select last_message_at from conversation where contact_id = ${lP.contact_id}` : [];
  ok("la conversación de la historia queda con fecha", Boolean(convP?.last_message_at), JSON.stringify(convP));
  const dirs = await sql`select direction from message where wa_message_id in ${sql([`wamid.073h.${RUN}.1`, `wamid.073h.${RUN}.2`])} order by wa_timestamp`;
  ok("la bienvenida automática de la app queda como saliente", dirs.map((d) => d.direction).join() === "in,out", JSON.stringify(dirs));

  // La planilla de antes del CRM: se importa con su fecha y sus etapas, y se
  // ata por teléfono. Re-ejecutable.
  const refQ = `PL-${RUN}Q`;
  refs.push(refQ);
  const filaQ = {
    id: refQ,
    nombre: "Planilla",
    apellido: `Vieja ${RUN}`,
    canal: "WhatsApp",
    telefono: fromN.slice(-10),
    origen: "Anuncio Google",
    click_id: `gclid:GCLID-Q-${RUN}`,
    // Como la planilla: sin segundos.
    fecha: new Date(Math.floor((Date.now() - 20 * 86_400_000) / 60_000) * 60_000).toISOString(),
    etapa: "compro",
    valorCentavos: 4_500_000,
  };
  r = await api("/api/leads-web/importar", { method: "POST", body: { filas: [filaQ] } });
  ok("importa la planilla", r.status === 200 && r.json?.nuevos === 1 && r.json?.porTelefono === 1, JSON.stringify(r.json));
  const lQ = await leadDe(refQ);
  ok("queda atado por teléfono, con su fecha", lQ?.contact_id === waN.contactId && lQ?.origen === "Google Ads" && Date.now() - new Date(lQ.created_at).getTime() > 19 * 86_400_000, JSON.stringify({ c: lQ?.contact_id, o: lQ?.origen }));
  const eQ = await etapasDe(refQ);
  ok("con sus etapas hasta Asiste y el valor", eQ.map((e) => e.etapa).join() === "recibido,conoce_informacion,visito,reservo,compro" && eQ.find((e) => e.etapa === "compro")?.valor_centavos === 4_500_000, JSON.stringify(eQ.map((e) => [e.etapa, e.valor_centavos])));
  r = await api("/api/leads-web/importar", { method: "POST", body: { filas: [filaQ] } });
  ok("importar otra vez no duplica", r.json?.nuevos === 0, JSON.stringify(r.json));

  // Clic derecho en la Bandeja: marcar como no leído y como leído.
  const [cvN] = await sql`select id from conversation where contact_id = ${waN.contactId} limit 1`;
  await api(`/api/conversations/${cvN.id}`, { method: "PATCH", body: { markRead: true } });
  r = await api(`/api/conversations/${cvN.id}`, { method: "PATCH", body: { markUnread: true } });
  ok("marcar como no leído", r.status === 200 && r.json?.conversation?.unreadCount === 1, JSON.stringify(r.json?.conversation?.unreadCount));
  r = await api(`/api/conversations/${cvN.id}`, { method: "PATCH", body: { markRead: true } });
  ok("y otra vez como leído", r.json?.conversation?.unreadCount === 0);

  // Quitar una cuenta del equipo: se va del equipo y se borra su usuario.
  const mailQ = `quitar-${RUN.toLowerCase()}@prueba.test`;
  r = await api("/api/settings/team", { method: "POST", body: { name: `Quitar ${RUN}`, email: mailQ, password: "una-clave-larga-123", role: "gestion" } });
  ok("se crea una cuenta de prueba", r.status === 201, JSON.stringify(r.json));
  const [mQ] = await sql`select m.id from member m join "user" u on u.id = m.user_id where u.email = ${mailQ}`;
  r = await api(`/api/settings/team/${mQ?.id}`, { method: "DELETE" });
  const [uQ] = await sql`select id from "user" where email = ${mailQ}`;
  ok("quitar la cuenta la borra", r.status === 204 && !uQ, JSON.stringify({ s: r.status, u: uQ }));

  // El repaso de Ajustes no rompe nada y lista lo que quedó sin chat.
  r = await api("/api/leads-web/repasar", { method: "POST" });
  ok("el repaso responde", r.status === 200 && Array.isArray(r.json?.sinChat), JSON.stringify(r.json).slice(0, 200));
  ok("el de hace más de 24 h sigue sin chat", r.json?.sinChat?.some((x) => x.ref === L.id));

  // Número nuevo que no mandó el mensaje de la web (lo borró o escribió otra
  // cosa): si hay un solo registro de WhatsApp reciente con su nombre de pila,
  // se ata igual.
  const PR = lead("PR", { nombre: "Prisciliana", apellido: `Sinmensaje ${RUN}`, ...conAnuncio, click_id: `gclid:GCLID-P-${RUN}` });
  await desdeLaWeb(endpoint, PR);
  const waPR = await escribe(`Prisciliana G ${RUN}`, "Hola buenas tardes, quería pedir un turno");
  const lPR = await hasta(async () => {
    const l = await leadDe(PR.id);
    return l?.contact_id ? l : null;
  });
  ok("sin el mensaje de la web: lo ata por nombre de pila si es el único", lPR?.contact_id === waPR.contactId, JSON.stringify(lPR));
  ok("y queda en Google Ads", (await opDe(waPR.contactId))?.origen === "Google Ads");

  // Dos registros con el mismo nombre de pila: no adivina, los sugiere en el
  // panel y la recepción elige con «Es esta persona».
  const T1 = lead("TA", { nombre: "Teodolinda", apellido: `Uno ${RUN}`, origen: "Directo" });
  const T2 = lead("TB", { nombre: "Teodolinda", apellido: `Dos ${RUN}`, ...conAnuncio, click_id: `gclid:GCLID-V-${RUN}` });
  await desdeLaWeb(endpoint, T1);
  await desdeLaWeb(endpoint, T2);
  const waTT = await escribe(`Teodolinda ${RUN}`, "Hola, quería consultar");
  await espera(1500);
  ok("con dos posibles no ata solo", !(await leadDe(T1.id))?.contact_id && !(await leadDe(T2.id))?.contact_id);
  r = await api(`/api/leads-web/contacto/${waTT.contactId}`);
  const idTB = (await leadDe(T2.id)).id;
  ok("el panel sugiere los dos", r.json?.lead === null && r.json?.candidatos?.length === 2, JSON.stringify(r.json));
  r = await api(`/api/leads-web/contacto/${waTT.contactId}`, { method: "POST", body: { leadWebId: idTB } });
  ok("«Es esta persona» lo ata a mano", r.status === 200 && (await leadDe(T2.id))?.vinculo === "manual", JSON.stringify(r.json));
  ok("y pasa a Google Ads", (await opDe(waTT.contactId))?.origen === "Google Ads");
  r = await api(`/api/leads-web/contacto/${waTT.contactId}`, { method: "POST", body: { leadWebId: (await leadDe(T1.id)).id } });
  ok("un chat ya atado no se ata a otro registro", r.status === 409, String(r.status));

  // Ficha sin teléfono (un familiar, o cargada desde la agenda) que después
  // aparece con chat: se unen y el turno pasa a la ficha del chat.
  const nSinTelUN = `Sintelefono ${RUN}`;
  nombres.push(nSinTelUN);
  r = await api("/api/contacts", { method: "POST", body: { name: nSinTelUN } });
  ok("se crea una ficha sin teléfono", r.status === 201, JSON.stringify(r.json));
  const idSinTelUN = r.json?.contact?.id;
  const cfgUN = (await api("/api/turnos/configuracion")).json;
  const profUN = cfgUN.profesionales.find((p) => p.activo);
  const primeraUN = cfgUN.tipos.find((t) => /primeraUN/i.test(t.nombre)) ?? cfgUN.tipos[0];
  r = await api("/api/turnos", {
    method: "POST",
    body: { contactId: idSinTelUN, nombre: nSinTelUN, profesionalId: profUN.id, tipoId: primeraUN.id, inicio: utc(habil(6), "09:15"), forzarHorario: true, sobreturno: true },
  });
  ok("se le carga un turno", r.status === 201, JSON.stringify(r.json));
  const turnoUN = r.json?.turno;
  if (/primeraUN/i.test(primeraUN.nombre)) {
    const hoyUN = (await api("/api/hoy")).json;
    ok("Hoy lista la primeraUN consulta sin origen", hoyUN?.sinOrigen?.some((t) => t.turnoId === turnoUN?.id), JSON.stringify(hoyUN?.sinOrigen?.length));
  }
  const waUN = await escribe(`Chat ${RUN} Unir`, "Hola, tengo turno");
  r = await api(`/api/contacts/${waUN.contactId}/unir`, { method: "POST", body: { otroId: idSinTelUN } });
  ok("unir fichas", r.status === 200, JSON.stringify(r.json));
  const [tUN] = await sql`select contact_id from turno where id = ${turnoUN?.id}`;
  const [fichaViejaUN] = await sql`select id from contact where id = ${idSinTelUN}`;
  ok("el turno pasa a la ficha del chat y la otra se borra", tUN?.contact_id === waUN.contactId && !fichaViejaUN, JSON.stringify({ tUN, fichaViejaUN }));
  r = await api(`/api/contacts/${waUN.contactId}/unir`, { method: "POST", body: { otroId: waPR.contactId } });
  ok("dos fichas con chat no se unen", r.status === 409, String(r.status));
  if (turnoUN?.oportunidadId) {
    r = await api(`/api/contacts/${waUN.contactId}/oportunidad`, { method: "PATCH", body: { oportunidadId: turnoUN.oportunidadId, origen: "No sabe" } });
    const hoyUN2 = (await api("/api/hoy")).json;
    ok("al elegir «No sabe» sale de la lista", r.status === 200 && !hoyUN2?.sinOrigen?.some((t) => t.turnoId === turnoUN?.id), JSON.stringify(r.json));
  }

  // La historia cargada a mano: un turno que ya pasó no se pega a la
  // consulta que la persona abrió después (sigue abierta, con su origen).
  const opAbiertaPR = await opDe(waPR.contactId);
  r = await api("/api/turnos", {
    method: "POST",
    body: {
      contactId: waPR.contactId,
      nombre: `Prisciliana G ${RUN}`,
      profesionalId: profUN.id,
      tipoId: primeraUN.id,
      inicio: utc(mesPasado(), "08:00"),
      forzarHorario: true,
      sobreturno: true,
      origen: "Página Web",
      notas: "Hora no registrada · de la planilla",
    },
  });
  ok("un turno del mes pasado se carga", r.status === 201, JSON.stringify(r.json));
  const [opSigue] = await sql`select estado, origen from oportunidad where id = ${opAbiertaPR.id}`;
  ok("y no toca la consulta abierta de ahora", r.json?.turno?.oportunidadId !== opAbiertaPR.id && opSigue.estado === opAbiertaPR.estado, JSON.stringify({ op: opSigue, turnoOp: r.json?.turno?.oportunidadId }));

  // El resumen para la auditoría: con su llave, sin nombres ni teléfonos.
  // Un formulario mandado dos veces: el segundo no se ata (el chat ya está
  // atado al primero) y el resumen lo marca como duplicado, no como alerta.
  const DU1 = lead("WXA", { nombre: "Jorgelino", apellido: `Dupl ${RUN}`, ...conAnuncio, click_id: `gclid:GCLID-WXA-${RUN}` });
  await desdeLaWeb(endpoint, DU1);
  const nDu = `Jorgelino ${RUN} Chat`;
  nombres.push(nDu);
  await escribe(nDu, `Hola, soy Jorgelino Dupl ${RUN}, vengo de la página web. Quiero consultar por un turno en el consultorio del Dr. Azize. Motivo: `);
  await hasta(async () => (await leadDe(DU1.id))?.contact_id);
  const DU2 = lead("WXB", { nombre: "Jorgelino Luis", apellido: `Dupl ${RUN}`, ...conAnuncio, click_id: `gclid:GCLID-WXB-${RUN}` });
  await desdeLaWeb(endpoint, DU2);
  await espera(1000);
  // Solo wbraid: no va a Google, pero el origen en el CRM sigue siendo Google Ads.
  ok("el de solo wbraid queda con origen Google Ads", (await leadDe(M.id))?.origen === "Google Ads", JSON.stringify(await leadDe(M.id)));

  let resR;
  const llaveResumen = process.env.RESUMEN_AUDITORIA_KEY;
  resR = await fetch(`${BASE}/api/leads-web/resumen`);
  ok("el resumen sin llave no se ve", resR.status === 401, String(resR.status));
  resR = await fetch(`${BASE}/api/leads-web/resumen?desde=${hoyBA()}&hasta=${hoyBA()}`, { headers: { "x-api-key": llaveResumen } });
  const textoResumen = await resR.text();
  ok("con la llave sí", resR.status === 200, textoResumen.slice(0, 200));
  const resumen = JSON.parse(textoResumen || "{}");
  ok("trae los registros de hoy con su código", resumen.registrosWeb?.lista?.some((l) => l.idLead === A.id), JSON.stringify(resumen.registrosWeb).slice(0, 200));
  ok("y ningún nombre ni teléfono", !/Prisciliana|Teodolinda|Web A |54911/.test(textoResumen), textoResumen.slice(0, 120));
  const du2 = resumen.registrosWeb?.lista?.find((l) => l.idLead === DU2.id);
  ok("el formulario repetido figura como duplicado del primero", !du2?.atado && du2?.duplicadoDe === DU1.id, JSON.stringify(du2));
  const sinAtarReales = resumen.registrosWeb?.lista?.filter((l) => !l.atado && l.conClic && !l.duplicadoDe).length;
  ok("y no cuenta en sinAtarConClic", resumen.registrosWeb?.sinAtarConClic === sinAtarReales, JSON.stringify({ s: resumen.registrosWeb?.sinAtarConClic, sinAtarReales }));
  const mR = resumen.registrosWeb?.lista?.find((l) => l.idLead === M.id);
  ok("en el resumen, el de solo wbraid es Google Ads y no importable", mR?.origen === "Google Ads" && mR?.importable === false, JSON.stringify(mR));
  ok("cuenta los que quedaron sin atar", typeof resumen.registrosWeb?.sinAtar === "number" && typeof resumen.turnos?.primerasConsultasSinOrigen === "number");

  // Hoy avisa de los chats de anuncios que esperan respuesta, con lo que
  // les queda de ventana; no los que la IA está contestando.
  await sql`update conversation set ai_enabled = false where contact_id = ${wa1.contactId}`;
  let hoyAn = (await api("/api/hoy")).json;
  const anA = hoyAn?.anunciosSinResponder?.find((a) => a.contactId === wa1.contactId);
  ok("Hoy lista el chat de Google Ads sin responder", anA?.origen === "Google Ads" && Date.parse(anA.vence) > Date.now(), JSON.stringify(hoyAn?.anunciosSinResponder?.slice(0, 2)));
  await sql`update conversation set last_message_at = now() + interval '1 second' where contact_id = ${wa1.contactId}`;
  hoyAn = (await api("/api/hoy")).json;
  ok("al contestarle, sale de la lista", !hoyAn?.anunciosSinResponder?.some((a) => a.contactId === wa1.contactId));
  await sql`update conversation set ai_enabled = true where contact_id = ${wa1.contactId}`;

  // La etapa se mueve sola, conteste quien conteste: la secretaría le da el
  // turno desde el celular y el lector lo carga en la Agenda (Confirmado).
  const nCel = `Celular ${RUN} Turno`;
  const waCel = await escribe(nCel, "Hola, quería un turno para la semana que viene");
  const fromCel = ultimoFrom;
  const cfgCel = (await api("/api/turnos/configuracion")).json;
  const profCel = cfgCel.profesionales.find((p) => p.activo);
  const diaCel = habil(8);
  const ddmm = `${Number(diaCel.slice(8, 10))}/${Number(diaCel.slice(5, 7))}`;
  const eco = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "WABA-073", changes: [{ field: "smb_message_echoes", value: {
      messaging_product: "whatsapp",
      metadata: { display_phone_number: "5491100000000", phone_number_id: pn },
      message_echoes: [{ from: "5491100000000", to: fromCel, id: `wamid.073.${RUN}.eco`, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: `Quedamos con el ${ddmm} a las 10:30 con ${profCel.nombre}. Le esperamos.` } }],
    } }] }],
  });
  ok("entra la respuesta desde el celular", (await postWa(eco)) === 200);
  await hasta(async () => (await sql`select 1 from conversation where contact_id = ${waCel.contactId} and lector_pendiente_desde is not null`).length > 0);
  const [cvCel] = await sql`select id, lector_pendiente_desde from conversation where contact_id = ${waCel.contactId}`;
  ok("la respuesta del celular deja el chat para leer", Boolean(cvCel?.lector_pendiente_desde), JSON.stringify(cvCel));
  // El webhook contesta 200 y guarda después: se espera a que esté.
  await hasta(async () => (await sql`select 1 from message m join conversation c on c.id = m.conversation_id where c.contact_id = ${waCel.contactId} and m.direction = 'out'`).length > 0);
  r = await api("/api/agent/releer", { method: "POST", body: { desde: new Date(Date.now() - 3600_000).toISOString(), ensayo: true } });
  const ensayoCel = r.json?.cambios?.find((c) => c.conversationId === cvCel.id);
  ok("el ensayo dice que quedó Confirmado con su turno", ensayoCel?.etapa === "reservo" && ensayoCel?.turno?.fecha === diaCel && ensayoCel?.turno?.hora === "10:30", JSON.stringify(r.json).slice(0, 300));
  ok("y el ensayo no toca nada", (await opDe(waCel.contactId))?.estado === "recibido");
  r = await api("/api/agent/releer", { method: "POST", body: { desde: new Date(Date.now() - 3600_000).toISOString(), ensayo: false } });
  const [tCel] = await sql`select t.inicio, t.notas, o.estado from turno t join oportunidad o on o.id = t.oportunidad_id where t.contact_id = ${waCel.contactId}`;
  ok("el turno quedó en la Agenda y la consulta en Confirmado", tCel?.estado === "reservo" && /leyendo el chat/.test(tCel?.notas ?? ""), JSON.stringify(tCel));
  r = await api("/api/agent/releer", { method: "POST", body: { desde: new Date(Date.now() - 3600_000).toISOString(), ensayo: false } });
  const nTurnosCel = (await sql`select count(*)::int as n from turno where contact_id = ${waCel.contactId}`)[0].n;
  ok("leerlo otra vez no duplica el turno", nTurnosCel === 1, String(nTurnosCel));

  // Poner al día los orígenes: el ensayo cuenta y no toca nada.
  const sinOrigenAntes = (await sql`select count(*)::int as n from oportunidad where organization_id = ${org} and origen is null`)[0].n;
  r = await api("/api/oportunidades/origen-anterior", { method: "POST", body: { ensayo: true } });
  const sinOrigenDespues = (await sql`select count(*)::int as n from oportunidad where organization_id = ${org} and origen is null`)[0].n;
  ok("el ensayo de orígenes cuenta sin tocar", r.status === 200 && typeof r.json?.pacientesAnteriores === "number" && sinOrigenAntes === sinOrigenDespues, JSON.stringify(r.json));

  // --- Las etapas ---
  r = await api(`/api/oportunidades/${opA.id}/estado`, { method: "PATCH", body: { estado: "conoce_informacion" } });
  ok("pasa a Conoce información", r.status === 200, JSON.stringify(r.json));
  const config = (await api("/api/turnos/configuracion")).json;
  const prof = config.profesionales.find((p) => p.activo);
  const tipo = config.tipos.find((t) => !t.profesionales?.length || t.profesionales.includes(prof.id)) ?? config.tipos[0];
  const dia = habil(5);
  r = await api("/api/turnos", {
    method: "POST",
    body: { contactId: wa1.contactId, nombre: nA, profesionalId: prof.id, tipoId: tipo.id, inicio: utc(dia, "10:00"), forzarHorario: true, sobreturno: true },
  });
  ok("la recepción le da turno (Confirmado)", r.status === 201, JSON.stringify(r.json));
  const turnoA = r.json?.turno;
  r = await api(`/api/turnos/${turnoA?.id}/estado`, { method: "PATCH", body: { accion: "asistio" } });
  ok("marca Asistió", r.status === 200, JSON.stringify(r.json));
  const eA = await etapasDe(A.id);
  ok(
    "quedan todas: Recibido, Conoce información, Preagenda (la que salteó), Confirmado y Asiste",
    eA.map((e) => e.etapa).join() === "recibido,conoce_informacion,visito,reservo,compro",
    eA.map((e) => e.etapa).join()
  );
  const reservo = eA.find((e) => e.etapa === "reservo");
  const compro = eA.find((e) => e.etapa === "compro");
  ok("Confirmado lleva el valor de la consulta (si el tipo tiene valor)", reservo && (reservo.valor_centavos === null || reservo.valor_centavos > 0), JSON.stringify(reservo));
  ok("Asiste lleva el importe (si hay valor)", compro && (compro.valor_centavos === null || compro.valor_centavos > 0), JSON.stringify(compro));
  r = await api(`/api/turnos/${turnoA?.id}/estado`, { method: "PATCH", body: { accion: "deshacer" } });
  await api(`/api/turnos/${turnoA?.id}/estado`, { method: "PATCH", body: { accion: "asistio" } });
  ok("deshacer y volver a marcar no duplica", (await etapasDe(A.id)).filter((e) => e.etapa === "compro").length === 1);

  // --- Acumulativo: de Recibido directo a Asiste, y después Cancela ---
  const opB = await opDe(wa2.contactId);
  r = await api(`/api/oportunidades/${opB.id}/estado`, { method: "PATCH", body: { estado: "compro" } });
  ok("B pasa directo de Recibido a Asiste", r.status === 200, JSON.stringify(r.json));
  const eB = await etapasDe(B.id);
  ok("tiene todas las anteriores, Confirmado incluido", eB.map((e) => e.etapa).join() === ETAPAS.join(), eB.map((e) => e.etapa).join());
  const horaDe = (e) => eB.find((x) => x.etapa === e)?.ocurrio_at?.getTime();
  ok("las salteadas con la hora de Asiste; Recibido con la suya", horaDe("reservo") === horaDe("compro") && horaDe("recibido") < horaDe("compro"));
  const motivoCancela = (await api("/api/oportunidades/motivos").catch(() => ({ json: null }))).json?.motivos?.[0] ?? "Otro";
  await api(`/api/oportunidades/${opB.id}/estado`, { method: "PATCH", body: { estado: "perdido", motivoCierre: motivoCancela } });
  ok("si después cancela, sus filas se quedan", (await etapasDe(B.id)).length === 5);

  // --- La llamada: la recepción la elige al cargar el turno ---
  const nombreC = `WebC Prueba ${RUN}`;
  nombres.push(nombreC);
  const idC = (await leadDe(C.id)).id;
  r = await api(`/api/leads-web/sugeridos?nombre=${encodeURIComponent(nombreC)}`);
  ok("sugiere la llamada de la web con ese nombre", r.json?.llamadas?.some((l) => l.id === idC), JSON.stringify(r.json));
  r = await api(`/api/leads-web/sugeridos?nombre=${encodeURIComponent(`Nadie ${RUN}`)}`);
  ok("con otro nombre no sugiere nada", r.json?.llamadas?.length === 0);
  r = await api("/api/turnos", {
    method: "POST",
    body: { nombre: nombreC, profesionalId: prof.id, tipoId: tipo.id, inicio: utc(dia, "11:00"), forzarHorario: true, sobreturno: true, leadWebId: idC, origen: "Referido" },
  });
  ok("carga el turno de la llamada", r.status === 201, JSON.stringify(r.json));
  const lC = await leadDe(C.id);
  ok("la llamada queda atada a mano", lC?.vinculo === "manual" && lC?.oportunidad_id === r.json?.turno?.oportunidadId, JSON.stringify(lC));
  const opC = (await sql`select origen from oportunidad where id = ${r.json?.turno?.oportunidadId}`)[0];
  ok("el turno de la llamada queda en Google Ads aunque eligieran otro origen", opC?.origen === "Google Ads", JSON.stringify(opC));
  ok("y quedan Recibido, Confirmado y las del medio", (await etapasDe(C.id)).map((e) => e.etapa).join() === "recibido,conoce_informacion,visito,reservo");

  // --- El panel del chat ---
  r = await api(`/api/leads-web/contacto/${wa1.contactId}`);
  ok("el panel sabe de dónde llegó", r.json?.lead?.palabraClave === "dolor lumbar especialista" && r.json?.lead?.conClic === true, JSON.stringify(r.json));

  // --- El archivo, como lo lee Google Ads ---
  const aj = (await api("/api/leads-web/ajustes")).json;
  const basic = (u, p) => ({ authorization: `Basic ${Buffer.from(`${u}:${p}`).toString("base64")}` });
  let res = await fetch(aj.archivo);
  ok("sin usuario y contraseña pide credenciales", res.status === 401 && /Basic/.test(res.headers.get("www-authenticate") ?? ""));
  res = await fetch(aj.archivo, { headers: basic(aj.usuario, "mal") });
  ok("con la contraseña mal, no", res.status === 401);
  res = await fetch(aj.archivo, { headers: basic(aj.usuario, aj.contrasena) });
  const csv = await res.text();
  ok("con las de Ajustes, el archivo", res.status === 200 && /text\/csv/.test(res.headers.get("content-type") ?? ""), String(res.status));
  const lineas = csv.trim().split("\r\n");
  ok("primera fila: los encabezados de Google (sin «Parameters»)", lineas[0] === "Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency,Order ID,GBRAID,WBRAID" && !csv.includes("Parameters"), lineas[0]);
  const deA = lineas.filter((l) => l.startsWith(`GCLID-A-${RUN},`));
  ok("5 filas del lead A, una por etapa", deA.length === 5, deA.join(" | "));
  ok("con el nombre de cada conversión", deA.some((l) => l.includes(`,${nombresConv.reservo},`)) && deA.some((l) => l.includes(`,${nombresConv.compro},`)));
  ok("Order ID fijo por lead y etapa (-CONF, -ASIS)", deA.some((l) => l.includes(`,${A.id}-CONF,`)) && deA.some((l) => l.includes(`,${A.id}-ASIS,`)));
  ok("la hora lleva la zona adentro (-03:00)", /^GCLID-A-[^,]+,[^,]+,\d{4}-\d\d-\d\d \d\d:\d\d:\d\d-03:00,/.test(deA[0] ?? ""), deA[0]);
  ok("el de Maps (sin clic) no va", !csv.includes(D.id));
  ok("la llamada sí va", lineas.some((l) => l.startsWith(`GCLID-C-${RUN},`)));
  ok("el de solo wbraid no va: con recuento «Una» Google no lo acepta", !csv.includes(M.id));
  const ultimas = (await api("/api/leads-web/ajustes")).json?.ultimas ?? [];
  const ultM = ultimas.find((u) => u.ref === M.id);
  ok("y en Ajustes queda marcado como no importable", !ultM || /No importable/.test(ultM.noImportable ?? ""), JSON.stringify(ultM));
  const deQ = lineas.filter((l) => l.includes(`,${refQ}-`));
  ok("lo importado sin segundos sale al final del minuto (:59)", deQ.length > 0 && deQ.every((l) => /:59-03:00,/.test(l)), deQ.join(" | "));
  ok("cada fila lleva uno solo de los tres", lineas.slice(1).every((l) => l.split(",").filter((_, i) => [0, 6, 7].includes(i)).filter(Boolean).length === 1));

  // La fila de ejemplo para configurar la conexión: al final, ayer a las 12, sin guardarse.
  const antes = (await sql`select count(*)::int as n from lead_web_conversion where organization_id = ${org}`)[0].n;
  await api("/api/leads-web/ajustes", { method: "PUT", body: { filaEjemplo: true } });
  res = await fetch(aj.archivo, { headers: basic(aj.usuario, aj.contrasena) });
  const conEjemplo = (await res.text()).trim().split("\r\n");
  const ayer = new Intl.DateTimeFormat("en-CA", { timeZone: ZONA }).format(new Date(Date.now() - 86_400_000));
  ok(
    "la fila de ejemplo va al final con el formato pedido",
    conEjemplo.at(-1) === `TEST_CONFIGURACION_GUDLIME,${nombresConv.reservo},${ayer} 12:00:00-03:00,100000,ARS,TEST-CONFIG-1,,`,
    conEjemplo.at(-1)
  );
  ok("y no se guarda como conversión", (await sql`select count(*)::int as n from lead_web_conversion where organization_id = ${org}`)[0].n === antes);
  await api("/api/leads-web/ajustes", { method: "PUT", body: { filaEjemplo: false } });
  res = await fetch(aj.archivo, { headers: basic(aj.usuario, aj.contrasena) });
  ok("apagada, no sale", !(await res.text()).includes("TEST_CONFIGURACION_GUDLIME"));

  // Apagar una etapa la saca del archivo; apagar el archivo, 404.
  await api("/api/leads-web/ajustes", { method: "PUT", body: { conversiones: { recibido: { activa: false } } } });
  res = await fetch(aj.archivo, { headers: basic(aj.usuario, aj.contrasena) });
  ok("una etapa apagada no sale", !(await res.text()).includes(`,${A.id}-REC,`));
  await api("/api/leads-web/ajustes", { method: "PUT", body: { googleActivo: false, conversiones: {} } });
  res = await fetch(aj.archivo, { headers: basic(aj.usuario, aj.contrasena) });
  ok("con el archivo apagado, no hay archivo", res.status === 404);
  await api("/api/leads-web/ajustes", { method: "PUT", body: { sitios: ajustesPrevios.sitios, googleActivo: ajustesPrevios.googleActivo } });
} catch (err) {
  console.log("✗ error:", err);
  fallas++;
} finally {
  const contactos = nombres.length
    ? (await sql`select id from contact where organization_id = ${org} and name in ${sql(nombres)}`).map((c) => c.id)
    : [];
  contactos.push(...contactosExtra);
  if (refs.length) await sql`delete from lead_web where organization_id = ${org} and ref in ${sql(refs)}`;
  if (contactos.length) {
    const ops = await sql`delete from turno where contact_id in ${sql(contactos)} returning oportunidad_id`;
    if (ops.length) await sql`delete from oportunidad where id in ${sql(ops.map((o) => o.oportunidad_id))}`;
    await sql`delete from oportunidad where contact_id in ${sql(contactos)}`;
    await sql`delete from conversation where contact_id in ${sql(contactos)}`.catch(() => {});
    await sql`delete from contact where id in ${sql(contactos)}`.catch(() => {});
  }
  if (conectoWa) await sql`delete from meta_credentials where organization_id = ${org}`.catch(() => {});
  await sql.end();
  iaFalsa.close();
  console.log(fallas ? `\n${fallas} falla(s)` : "\nTodo verde");
  process.exit(fallas ? 1 : 0);
}
