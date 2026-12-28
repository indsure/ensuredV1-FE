import { useEffect } from "react";
import type { MouseEvent } from "react";

export const DEMO_URL = "https://calendly.com/deep-indsure/30min";

type CalendlyWindow = Window & { Calendly?: { initPopupWidget: (o: { url: string }) => void } };

/** Loads Calendly's popup for as long as the page is open. */
export function useCalendlyWidget() {
  useEffect(() => {
    const link = document.createElement("link");
    link.href = "https://assets.calendly.com/assets/external/widget.css";
    link.rel = "stylesheet";
    document.head.appendChild(link);

    const script = document.createElement("script");
    script.src = "https://assets.calendly.com/assets/external/widget.js";
    script.async = true;
    document.head.appendChild(script);

    return () => {
      document.head.removeChild(link);
      document.head.removeChild(script);
    };
  }, []);
}

/** Opens the popup where it is loaded, and Calendly in a new tab where it is not. */
export function openCalendly(e: MouseEvent) {
  e.preventDefault();
  const calendly = (window as CalendlyWindow).Calendly;
  if (calendly) calendly.initPopupWidget({ url: DEMO_URL });
  else window.open(DEMO_URL, "_blank", "noopener,noreferrer");
}
