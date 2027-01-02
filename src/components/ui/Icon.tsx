import type { LucideIcon } from "lucide-react";

/** One stroke weight for every icon. 18px inside controls, 20px for navigation, 16px in dense rows. */
export function Icon({
  icon: Glyph,
  size = 18,
  className = "",
}: {
  icon: LucideIcon;
  size?: 16 | 18 | 20;
  className?: string;
}) {
  return <Glyph aria-hidden="true" size={size} strokeWidth={1.75} className={`shrink-0 ${className}`} />;
}
