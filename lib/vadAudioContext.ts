/**
 * Weckt den von vad-web (@ricky0123/vad-web) erzeugten AudioContext explizit auf.
 *
 * vad-web erzeugt seinen AudioContext selbst (new AudioContext()) und ruft
 * NIE resume() auf – weder beim Initialisieren noch im Resume-Pfad von
 * start() (dort wird nur frameProcessor.resume() + resumeStream() gemacht).
 * Ausserhalb einer Nutzer-Geste – der VAD-prewarm laeuft bewusst in einem
 * setTimeout – startet der Context suspendiert und bleibt es. Die Folge:
 * es fliessen keine Audio-Frames, der Pegel bleibt auf 0 und der VAD
 * erkennt keine Sprache, obwohl der Record-Knopf aktiv erscheint.
 *
 * Innerhalb einer Geste (Record-Klick / F9) gelingt resume() zuverlaessig.
 * Ausserhalb (prewarm) kann resume() wirkungslos bleiben – das ist
 * ungefaehrlich, weil spaetestens der erste Record-Klick erneut aufweckt.
 *
 * Die Funktion ist bewusst vom React-Hook entkoppelt, damit sie isoliert
 * testbar ist (der Hook selbst haengt an getUserMedia/AudioWorklet).
 */
export async function resumeVadAudioContext(vad: unknown): Promise<void> {
  const ctx = (vad as { _audioContext?: AudioContext } | null | undefined)?._audioContext;
  if (!ctx) return;
  try {
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
  } catch {
    /* ignore – wird bei der naechsten Nutzer-Geste erneut versucht */
  }
}
