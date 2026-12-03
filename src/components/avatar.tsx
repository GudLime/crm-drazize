/* eslint-disable @next/next/no-img-element -- el icono de la marca, ya chico y servido por el CRM */
import { avatarColor, cn, initials } from "@/lib/utils";

/**
 * Avatar de contacto: iniciales sobre color estable (FR-006). v10 — Un
 * contacto de la empresa lleva el logo de la empresa (Configuración → Marca).
 */
export function ContactAvatar({
  name,
  seed,
  size = "md",
  empresa = false,
}: {
  name: string;
  /** Semilla del color (id o teléfono): estable para el mismo contacto. */
  seed: string;
  size?: "sm" | "md" | "lg";
  /** v10 — Es de la empresa: la foto es el logo. */
  empresa?: boolean;
}) {
  const sizes = {
    sm: "h-7 w-7 text-[10px]",
    md: "h-9 w-9 text-xs",
    lg: "h-12 w-12 text-sm",
  } as const;
  if (empresa) {
    return (
      <div
        className={cn("flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-border bg-card", sizes[size])}
        aria-hidden
      >
        <img src="/api/branding/favicon" alt="" className="size-[70%] object-contain" />
      </div>
    );
  }
  return (
    <div
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full font-semibold text-white",
        sizes[size],
        avatarColor(seed)
      )}
      aria-hidden
    >
      {initials(name)}
    </div>
  );
}
