import { describe, expect, it } from "vitest";
import {
  canalDeLaWeb,
  conversionesConfiguradas,
  csvDeConversiones,
  horaDePared,
  identificadorDeClic,
  origenQueQueda,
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
    expect(lineas[0]).toBe("Parameters:TimeZone=America/Argentina/Buenos_Aires");
    expect(lineas[1]).toBe("Google Click ID,Conversion Name,Conversion Time,Conversion Value,Conversion Currency,Order ID");
    expect(lineas[2]).toBe("Cj0KCQ,Confirmado (CRM),2026-12-09 14:05:00,120000.00,ARS,AZ-R3CA5E-RESERVO");
    expect(lineas[3]).toBe('"Cj,raro",Recibido (CRM),2026-12-09 14:05:00,,,AZ-X-RECIBIDO');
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
