import { describe, expect, it } from "vitest";
import {
  canalDeLaWeb,
  conversionesConfiguradas,
  csvDeConversiones,
  horaDePared,
  clicParaGoogle,
  clicParaElArchivo,
  horaParaGoogle,
  motivoNoImportable,
  desfasajeDeZona,
  etapasHasta,
  filaDeEjemplo,
  elegirLead,
  elegirMensaje,
  identificadorDeClic,
  motivoDelMensaje,
  origenQueQueda,
  parecidoDeNombres,
  leadWebEntranteSchema,
  nombreDelMensaje,
  orderIdDe,
  origenesCandidatos,
  refDelMensaje,
  vieneDeLaWeb,
} from "@/lib/leads-web";

/** 073 — Leads de la web y archivo de conversiones para Google Ads. */

const MENSAJE =
  "Hola, soy Juan Pérez, vengo de la página web (ref. AZ-R3CA5E). Quiero consultar por un turno en el consultorio del Dr. Azize. Motivo: columna lumbar.";

describe("el mensaje que abre la web", () => {
  it("lee el código, aunque cambie la forma", () => {
    expect(refDelMensaje(MENSAJE)).toBe("AZ-R3CA5E");
    expect(refDelMensaje("hola ref: az-r3ca5e")).toBe("AZ-R3CA5E");
    expect(refDelMensaje("Hola, quiero un turno")).toBeNull();
    expect(refDelMensaje("AZ-R3CA5E sin la palabra ref")).toBeNull();
  });

  it("reconoce que viene de la web y saca el nombre", () => {
    expect(vieneDeLaWeb(MENSAJE)).toBe(true);
    expect(vieneDeLaWeb("Hola, vengo de Instagram")).toBe(false);
    expect(nombreDelMensaje(MENSAJE)).toBe("juan perez");
    expect(nombreDelMensaje("Hola, soy María José Núñez. Quiero consultar")).toBe("maria jose nunez");
    expect(nombreDelMensaje("Hola, vengo de la página web")).toBeNull();
  });
});

describe("lo que manda el sitio", () => {
  it("separa el tipo de identificador de clic", () => {
    expect(identificadorDeClic("gclid:Cj0KCQ")).toEqual({ gclid: "Cj0KCQ", gbraid: null, wbraid: null });
    expect(identificadorDeClic("wbraid:abc")).toEqual({ gclid: null, gbraid: null, wbraid: "abc" });
    expect(identificadorDeClic("")).toEqual({ gclid: null, gbraid: null, wbraid: null });
  });

  it("el canal y el origen del CRM que le toca", () => {
    expect(canalDeLaWeb("WhatsApp")).toBe("whatsapp");
    expect(canalDeLaWeb("Llamada · '+54 11 3857-9239")).toBe("llamada");
    expect(origenesCandidatos("Directo", true)[0]).toBe("Google Ads");
    expect(origenesCandidatos("Anuncio Google", false)[0]).toBe("Google Ads");
    expect(origenesCandidatos("Perfil de Empresa (Maps)", false)[0]).toBe("Google Maps");
    expect(origenesCandidatos("Orgánico Google", false)).toEqual(["Página Web"]);
    expect(origenesCandidatos("Redes (l.instagram.com)", false)[0]).toBe("Instagram");
  });

  it("acepta el cuerpo de la planilla tal cual", () => {
    const r = leadWebEntranteSchema.safeParse({
      id: "AZ-R3CA5E",
      nombre: "Juan",
      apellido: "Pérez",
      canal: "WhatsApp",
      telefono: "",
      motivo: "Columna lumbar",
      boton: "zona:lumbar",
      ms: 5400,
      hp: "",
      origen: "Anuncio Google",
      keyword: "dolor lumbar especialista",
      campana: "GL_CONV_Columna_Recoleta",
      click_id: "gclid:Cj0KCQ",
      ga_cid: "1.2",
    });
    expect(r.success).toBe(true);
  });
});

describe("conversiones", () => {
  it("nombres por defecto con la etapa de la instancia", () => {
    const nombres: Record<string, string> = { reservo: "Confirmado", compro: "Asiste" };
    const c = conversionesConfiguradas({ visito: { nombre: "Preagenda web", activa: false } }, (e) => nombres[e] ?? e);
    expect(c.reservo).toEqual({ nombre: "Confirmado (CRM)", activa: true });
    expect(c.visito).toEqual({ nombre: "Preagenda web", activa: false });
  });

  it("arma el archivo de Google Ads con la hora del negocio", () => {
    const d = new Date("2026-12-09T17:05:00Z");
    expect(horaDePared(d, "America/Argentina/Buenos_Aires")).toBe("2026-12-09 14:05:00");
    const csv = csvDeConversiones(
      [
        { gclid: "Cj0KCQ", nombre: "Confirmado (CRM)", ocurrioAt: d, valorCentavos: 12_000_000, moneda: "ARS", orderId: orderIdDe("AZ-R3CA5E", "reservo") },
        { gclid: "Cj,raro", nombre: "Recibido (CRM)", ocurrioAt: d, valorCentavos: null, moneda: "ARS", orderId: "AZ-X-RECIBIDO" },
      ],
      "America/Argentina/Buenos_Aires"
    );
    const lineas = csv.trim().split("\r\n");
    expect(lineas[0]).toBe("Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency,Order ID,GBRAID,WBRAID");
    expect(lineas[1]).toBe("Cj0KCQ,Confirmado (CRM),2026-12-09 14:05:00-03:00,120000,ARS,AZ-R3CA5E-CONF,,");
    expect(lineas[2]).toBe('"Cj,raro",Recibido (CRM),2026-12-09 14:05:00-03:00,,,AZ-X-RECIBIDO,,');
    expect(csv).not.toContain("Parameters");
  });
});

describe("choque de orígenes (gana Google Ads)", () => {
  it("Google Ads pisa a cualquier otro; los demás no pisan nada", () => {
    expect(origenQueQueda(null, "Página Web")).toBe("Página Web");
    expect(origenQueQueda("Página Web", "Google Ads")).toBe("Google Ads");
    expect(origenQueQueda("Meta Ads", "Google Ads")).toBe("Google Ads");
    expect(origenQueQueda("Teléfono · paciente que vuelve", "google ads")).toBe("google ads");
    expect(origenQueQueda("Google Ads", "Meta Ads")).toBe("Google Ads");
    expect(origenQueQueda("Google Ads", "Página Web")).toBe("Google Ads");
    expect(origenQueQueda("Instagram", "Página Web")).toBe("Instagram");
    expect(origenQueQueda("Instagram", null)).toBe("Instagram");
  });
});

describe("sin código: el registro por el nombre", () => {
  const at = new Date("2026-12-09T15:00:00Z");
  const hace = (min: number) => new Date(at.getTime() - min * 60_000);
  const cand = (id: string, nombre: string, apellido: string, min: number, motivo: string | null = null) => ({ id, nombre, apellido, motivo, createdAt: hace(min) });

  it("compara sin tildes ni mayúsculas, y acepta un segundo nombre", () => {
    expect(parecidoDeNombres("José PÉREZ", "jose perez")).toBe(3);
    expect(parecidoDeNombres("Juan Pérez", "Juan Carlos Pérez")).toBe(2);
    expect(parecidoDeNombres("Juan", "Juan Pérez")).toBe(0);
    expect(parecidoDeNombres("Juan Pérez", "Juana Pérez")).toBe(0);
  });

  it("lee el motivo del final del mensaje", () => {
    expect(motivoDelMensaje("Quiero consultar por un turno. Motivo: Columna lumbar.")).toBe("columna lumbar");
    expect(motivoDelMensaje("Quiero consultar por un turno. Motivo: ")).toBeNull();
  });

  it("con dos registros del mismo nombre, el más cercano en hora", () => {
    const c = [cand("viejo", "Ana", "Gómez", 20 * 60), cand("nuevo", "ana", "gomez", 3)];
    expect(elegirLead(c, { nombreMensaje: "ana gomez", perfil: null, motivo: null, at })?.id).toBe("nuevo");
  });

  it("el motivo desempata antes que la hora", () => {
    const c = [cand("rodilla", "Ana", "Gómez", 2, "Rodilla"), cand("lumbar", "Ana", "Gómez", 30, "Columna lumbar")];
    expect(elegirLead(c, { nombreMensaje: "ana gomez", perfil: null, motivo: "columna lumbar", at })?.id).toBe("lumbar");
  });

  it("si el nombre del mensaje no coincide, prueba con el del perfil; el exacto le gana al parcial", () => {
    const c = [cand("a", "Lucía", "Fernández", 5), cand("b", "Lucía", "Fernández Ruiz", 1)];
    expect(elegirLead(c, { nombreMensaje: "lu", perfil: "Lucia Fernandez", motivo: null, at })?.id).toBe("a");
    expect(elegirLead(c, { nombreMensaje: "lucia fernandez", perfil: null, motivo: null, at })?.id).toBe("a");
    expect(elegirLead(c, { nombreMensaje: "pedro gomez", perfil: "Pedro", motivo: null, at })).toBeNull();
  });

  it("el desfasaje de Buenos Aires", () => {
    expect(desfasajeDeZona(at, "America/Argentina/Buenos_Aires")).toBe("-03:00");
    expect(desfasajeDeZona(at, "UTC")).toBe("+00:00");
  });
});

describe("fila de ejemplo para configurar la conexión", () => {
  it("ayer a las 12 en Buenos Aires, con el formato exacto", () => {
    const ahora = new Date("2026-12-09T23:10:00Z"); // 20:10 en Buenos Aires
    const f = filaDeEjemplo("Confirmado (CRM)", "America/Argentina/Buenos_Aires", ahora);
    const csv = csvDeConversiones([f], "America/Argentina/Buenos_Aires").trim().split("\r\n");
    expect(csv[1]).toBe("TEST_CONFIGURACION_GUDLIME,Confirmado (CRM),2026-12-08 12:00:00-03:00,100000,ARS,TEST-CONFIG-1,,");
  });

  it("de madrugada en Buenos Aires (ya otro día en UTC) sigue siendo ayer de acá", () => {
    const ahora = new Date("2026-12-10T02:30:00Z"); // 23:30 del 9 en Buenos Aires
    const f = filaDeEjemplo("Confirmado (CRM)", "America/Argentina/Buenos_Aires", ahora);
    expect(csvDeConversiones([f], "America/Argentina/Buenos_Aires")).toContain(",2026-12-08 12:00:00-03:00,");
  });
});

describe("gbraid y wbraid", () => {
  it("uno solo por fila: gclid, si no gbraid, si no wbraid", () => {
    expect(clicParaGoogle({ gclid: "G", gbraid: "B", wbraid: "W" })).toEqual({ gclid: "G", gbraid: null, wbraid: null });
    expect(clicParaGoogle({ gclid: null, gbraid: "B", wbraid: "W" })).toEqual({ gclid: null, gbraid: "B", wbraid: null });
    expect(clicParaGoogle({ gclid: null, gbraid: null, wbraid: "W" })).toEqual({ gclid: null, gbraid: null, wbraid: "W" });
    expect(clicParaGoogle({ gclid: null, gbraid: null, wbraid: null })).toBeNull();
  });

  it("las filas de gbraid y wbraid dejan vacío Google Click ID", () => {
    const d = new Date("2026-12-09T17:05:00Z");
    const base = { nombre: "Asiste (CRM)", ocurrioAt: d, valorCentavos: 9_000_000, moneda: "ARS" };
    const csv = csvDeConversiones(
      [
        { ...base, gclid: null, gbraid: "GB1", wbraid: null, orderId: "AZ-1-COMPRO" },
        { ...base, gclid: null, gbraid: null, wbraid: "WB1", orderId: "AZ-2-COMPRO" },
      ],
      "America/Argentina/Buenos_Aires"
    )
      .trim()
      .split("\r\n");
    expect(csv[1]).toBe(",Asiste (CRM),2026-12-09 14:05:00-03:00,90000,ARS,AZ-1-COMPRO,GB1,");
    expect(csv[2]).toBe(",Asiste (CRM),2026-12-09 14:05:00-03:00,90000,ARS,AZ-2-COMPRO,,WB1");
  });
});

describe("acumulativo", () => {
  it("una etapa trae todas las anteriores", () => {
    expect(etapasHasta("compro")).toEqual(["recibido", "conoce_informacion", "visito", "reservo", "compro"]);
    expect(etapasHasta("reservo")).toEqual(["recibido", "conoce_informacion", "visito", "reservo"]);
    expect(etapasHasta("recibido")).toEqual(["recibido"]);
    expect(etapasHasta("perdido")).toEqual([]);
  });

  it("Order ID fijo por lead y etapa", () => {
    expect(orderIdDe("AZ-R3CA5E", "reservo")).toBe("AZ-R3CA5E-CONF");
    expect(orderIdDe("AZ-R3CA5E", "compro")).toBe("AZ-R3CA5E-ASIS");
    expect(orderIdDe("AZ-R3CA5E", "visito")).toBe("AZ-R3CA5E-PRE");
    expect(orderIdDe("AZ-R3CA5E", "conoce_informacion")).toBe("AZ-R3CA5E-INFO");
    expect(orderIdDe("AZ-R3CA5E", "recibido")).toBe("AZ-R3CA5E-REC");
  });
});

describe("elegirMensaje", () => {
  const lead = { nombre: "Brenda", apellido: "Merlo", motivo: null, createdAt: new Date("2026-12-11T16:36:00Z") };
  const msg = (id: string, texto: string, at: string, perfil: string | null = null) => ({
    conversationId: id,
    contactId: `ct_${id}`,
    texto,
    perfil,
    at: new Date(at),
  });
  it("encuentra el chat aunque el registro haya llegado después del mensaje", () => {
    const m = elegirMensaje({ ...lead, createdAt: new Date("2026-12-11T16:40:00Z") }, [
      msg("a", "Hola, soy Brenda Merlo, vengo de la página web. Quiero consultar por un turno. Motivo: ciático", "2026-12-11T16:37:38Z"),
    ]);
    expect(m?.conversationId).toBe("a");
  });
  it("descarta mensajes que no son de la web o con otro nombre", () => {
    expect(
      elegirMensaje(lead, [
        msg("a", "Hola, soy Brenda Merlo, quería un turno", "2026-12-11T16:37:00Z"),
        msg("b", "Hola, soy Ana Gómez, vengo de la página web.", "2026-12-11T16:37:00Z", "Brenda"),
      ])
    ).toBeNull();
  });
  it("con dos chats del mismo nombre, el más cercano", () => {
    const m = elegirMensaje(lead, [
      msg("lejos", "Hola, soy Brenda Merlo, vengo de la página web.", "2026-12-12T10:00:00Z"),
      msg("cerca", "Hola, soy Brenda Merlo, vengo de la página web.", "2026-12-11T16:38:00Z"),
    ]);
    expect(m?.conversationId).toBe("cerca");
  });
});

describe("hora y clic para el archivo de Google Ads", () => {
  const ahora = new Date("2026-12-15T18:00:00Z");
  it("una hora importada sin segundos va al final del minuto", () => {
    expect(horaParaGoogle(new Date("2026-12-04T20:08:00Z"), null, ahora).toISOString()).toBe("2026-12-04T20:08:59.000Z");
  });
  it("una hora real con segundos no se toca", () => {
    expect(horaParaGoogle(new Date("2026-12-04T20:08:12.345Z"), null, ahora).toISOString()).toBe("2026-12-04T20:08:12.345Z");
  });
  it("nunca antes de la etapa anterior ni después de ahora", () => {
    expect(horaParaGoogle(new Date("2026-12-04T20:08:10Z"), new Date("2026-12-04T20:08:59Z"), ahora).toISOString()).toBe("2026-12-04T20:08:59.000Z");
    expect(horaParaGoogle(new Date("2026-12-15T18:00:00Z"), null, ahora).toISOString()).toBe(ahora.toISOString());
  });
  it("solo el gclid va al archivo; GBRAID y WBRAID quedan como no importables", () => {
    expect(clicParaElArchivo({ gclid: "G" })).toEqual({ gclid: "G", gbraid: null, wbraid: null });
    expect(clicParaElArchivo({ gclid: null })).toBeNull();
    expect(motivoNoImportable({ gclid: null, gbraid: "B", wbraid: null })).toMatch(/No importable/);
    expect(motivoNoImportable({ gclid: "G", gbraid: "B", wbraid: null })).toBeNull();
    expect(motivoNoImportable({ gclid: null, gbraid: null, wbraid: null })).toBeNull();
  });
});
