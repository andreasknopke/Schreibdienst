"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Kompaktes Mikrofonpegel-Meter als Segmentbalken – wie beim Mikrophontest.
 *
 * Zeigt den aktuellen Aufnahmepegel (0-100) als von links nach rechts
 * gefüllte Balkensegmente an. Die Farbzonen signalisieren die Qualität:
 *   - grün  = guter Pegel
 *   - gelb  = Warnbereich (zu leise bzw. fast übersteuernd)
 *   - rot   = Übersteuerung (Clipping)
 *
 * Der Status-Text nutzt einen geglätteten Peak-Hold, damit kurze Spitzen
 * (z. B. ein einzelnes übersteuertes Wort) sichtbar bleiben und der Hinweis
 * "Zu leise" nicht schon bei normaler Sprachpause anspringt.
 */

interface MicLevelMeterProps {
  /** Aktueller Pegel 0-100 (live, aus der Aufnahme). */
  level: number;
  /** Nur während einer aktiven Aufnahme ausfüllen; sonst inaktiv anzeigen. */
  active: boolean;
  /** Anzahl der Segmente (Standard: 16). */
  segments?: number;
  /** Optionales Element (z.B. Boost-Button), das direkt an die Balken anschließt. */
  children?: React.ReactNode;
  /** Kompakte Darstellung für schmale Viewports – weniger Segmente, kein Status-Text. */
  compact?: boolean;
}

// Schwellen (in Prozent des Pegels) für die Farbzonen und den Status.
const ZONE_YELLOW_START = 78; // ab hier gelb (Warnbereich)
const ZONE_RED_START = 92; // ab hier rot (Übersteuerung)
const STATUS_TOO_QUIET = 18; // Peak unterhalb => "Zu leise"

type LevelStatus = "quiet" | "ok" | "hot";

function zoneColor(index: number, total: number): string {
  const pct = ((index + 1) / total) * 100;
  if (pct >= ZONE_RED_START) return "bg-red-500";
  if (pct >= ZONE_YELLOW_START) return "bg-yellow-400";
  return "bg-green-500";
}

export default function MicLevelMeter({ level, active, segments = 16, children, compact = false }: MicLevelMeterProps) {
  // Geglätteter Peak für den Status-Text: steigt sofort, fällt langsam ab.
  const [peak, setPeak] = useState(0);
  const peakRef = useRef(0);

  useEffect(() => {
    if (!active) {
      peakRef.current = 0;
      setPeak(0);
      return;
    }
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(200, now - last) / 1000;
      last = now;
      // Peak mit ~40%/s abklingen lassen, aber Momentanwert sofort übernehmen.
      let p = peakRef.current - 40 * dt;
      if (level > p) p = level;
      if (p < 0) p = 0;
      peakRef.current = p;
      setPeak(p);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active, level]);

  const displaySegments = compact ? Math.min(segments, 8) : segments;
  const litCount = active ? Math.round((Math.min(100, level) / 100) * displaySegments) : 0;

  let status: LevelStatus = "ok";
  if (active) {
    if (peak >= ZONE_RED_START) status = "hot";
    else if (peak < STATUS_TOO_QUIET) status = "quiet";
  }

  const statusText = !active ? "" : status === "hot" ? "Übersteuert" : status === "quiet" ? "Zu leise" : "OK";
  const statusClass =
    status === "hot"
      ? "text-red-600 dark:text-red-400"
      : status === "quiet"
        ? "text-yellow-600 dark:text-yellow-400"
        : "text-green-600 dark:text-green-400";

  return (
    <div className="flex items-center gap-2 min-w-0" title="Mikrofonpegel – grün ok, gelb Warnbereich, rot übersteuert">
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={compact ? 14 : 16}
        height={compact ? 14 : 16}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        className="text-gray-400 shrink-0"
        aria-hidden="true"
      >
        <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
        <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      </svg>
      <div className="flex items-center gap-[2px] shrink-0" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level)} aria-label="Mikrofonpegel">
        {Array.from({ length: displaySegments }, (_, i) => (
          <span
            key={i}
            className={`h-3 w-[5px] rounded-[1px] transition-colors duration-75 ${
              i < litCount ? zoneColor(i, displaySegments) : "bg-gray-200 dark:bg-gray-700"
            }`}
          />
        ))}
      </div>
      {children}
      {!compact && (
        <span className={`w-[5.5rem] text-[11px] font-medium tabular-nums ${statusClass}`}>{statusText}</span>
      )}
    </div>
  );
}
