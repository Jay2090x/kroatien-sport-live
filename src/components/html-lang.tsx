"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/** Fallback: DE- und HR-Root-Layouts setzen lang bereits serverseitig; das Boot-Skript und der Effekt fangen Client-Navigation und veraltete Caches ab. */
export const HTML_LANG_BOOT = `(function(){try{if(/^\\/hr(\\/|$)/.test(location.pathname))document.documentElement.lang="hr"}catch(e){}})();`;

export function HtmlLang() {
  const path = usePathname();
  useEffect(() => {
    document.documentElement.lang = /^\/hr(\/|$)/.test(path ?? "") ? "hr" : "de";
  }, [path]);
  return null;
}
