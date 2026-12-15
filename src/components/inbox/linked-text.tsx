import { splitLinks, splitPhones } from "@/lib/linkify";
import { EscribirANumero } from "@/components/inbox/escribir-a-numero";

/**
 * 040 — Texto de un mensaje con sus URL clicables; abren en otra pestaña.
 * Los teléfonos que pasa el paciente (el de un familiar, por ejemplo) se
 * tocan para escribirles sin copiar y pegar.
 */
export function LinkedText({ text, telefonos = true }: { text: string | null | undefined; telefonos?: boolean }) {
  if (!text) return null;
  return (
    <>
      {splitLinks(text).map((part, i) =>
        part.type === "link" ? (
          <a
            key={i}
            href={part.href}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="break-all text-brand-ink underline underline-offset-2 hover:opacity-80"
          >
            {part.text}
          </a>
        ) : telefonos ? (
          splitPhones(part.text).map((p, j) =>
            p.type === "phone" ? <EscribirANumero key={`${i}-${j}`} telefono={p.text} /> : <span key={`${i}-${j}`}>{p.text}</span>
          )
        ) : (
          part.text
        )
      )}
    </>
  );
}
