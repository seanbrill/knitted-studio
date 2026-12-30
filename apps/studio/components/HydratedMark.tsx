"use client";

import { useEffect } from "react";

/**
 * Sets data-hydrated on <html> once React has hydrated and attached its handlers.
 * The server-rendered buttons look clickable before that, and a click then does nothing;
 * the e2e helpers wait for this marker before the first action on a page.
 */
export function HydratedMark() {
  useEffect(() => {
    document.documentElement.dataset.hydrated = "true";
  }, []);
  return null;
}
