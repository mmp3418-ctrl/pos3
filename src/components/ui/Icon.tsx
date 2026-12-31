import type { LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

type IconProps = {
  icon: LucideIcon;
  size?: "md" | "sm";
  className?: string;
};

export function Icon({ icon: Glyph, size = "md", className }: IconProps) {
  return (
    <Glyph
      strokeWidth={1.6}
      aria-hidden="true"
      className={cn("shrink-0", size === "sm" ? "h-4 w-4" : "h-[18px] w-[18px]", className)}
    />
  );
}
