"use client";

import type { AnchorHTMLAttributes, MouseEvent } from "react";

import { navigate } from "@/lib/navigation/client";
import { resolveAppHref } from "@/lib/navigation/routes";

type AppLinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & { href: string };

/** A link between dashboard pages that needs no server round trip. */
export function AppLink({ href, onClick, children, ...rest }: AppLinkProps) {
  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      (rest.target && rest.target !== "_self") ||
      !resolveAppHref(href)
    ) {
      return;
    }
    event.preventDefault();
    navigate(href);
  }

  return (
    <a href={href} onClick={handleClick} {...rest}>
      {children}
    </a>
  );
}
