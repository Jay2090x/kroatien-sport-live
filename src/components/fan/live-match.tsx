"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Ticker } from "@/lib/sources/live";
import { reportFromTicker } from "@/lib/match-report-ticker";
import type { ReportLang } from "@/lib/match-report";

const POLL_MS = 120_000;
const Ctx = createContext<Ticker | null>(null);

/** Hält den Ticker-Stand eines Länderspiels (und lädt ihn im Live-Fenster alle 2 min nach) – Kurzbericht und Ticker lesen denselben Stand. */
export function LiveMatchProvider({ initial, poll, children }: { initial: Ticker; poll: boolean; children: ReactNode }) {
  const [tk, setTk] = useState<Ticker>(initial);
  const active = poll && tk.state !== "post";

  useEffect(() => {
    if (!active) return;
    const run = async () => {
      if (document.hidden) return;
      try {
        const r = await fetch(`/api/live?event=${encodeURIComponent(tk.eventId)}`, { cache: "no-store" });
        if (!r.ok) return;
        const j = (await r.json()) as { ticker: Ticker | null };
        if (j.ticker && j.ticker.eventId === tk.eventId) setTk(j.ticker);
      } catch {
        /* nächster Versuch in 2 min */
      }
    };
    const id = setInterval(run, POLL_MS);
    const onVis = () => {
      if (!document.hidden) run();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [active, tk.eventId]);

  return <Ctx.Provider value={tk}>{children}</Ctx.Provider>;
}

export const useLiveMatch = () => useContext(Ctx);

/** Automatischer Kurzbericht (aus den Ticker-Daten, DE oder HR) – direkt unter dem Spielkopf, vor allen Videos. */
export function MatchReportCard({
  initial,
  names,
  lang,
  title,
  titleLive,
  note,
}: {
  initial: Ticker;
  names: { home: string; away: string };
  lang: ReportLang;
  title: string;
  titleLive: string;
  note: string;
}) {
  const tk = useLiveMatch() ?? initial;
  const r = reportFromTicker(tk, names, lang);
  if (!r) return null;
  return (
    <section className="card" aria-labelledby="mr-h">
      <h2 id="mr-h">{r.live ? titleLive : title}</h2>
      <p className="mr-text">{r.sentences.join(" ")}</p>
      <p className="footnote">{note}</p>
    </section>
  );
}
