'use client';
import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';

interface MicrophoneContextValue {
  /** Aktuelle deviceId (null = System-Standard) */
  deviceId: string | null;
  /** Anzeigename des aktuellen Mikrofons */
  deviceLabel: string;
  /** Liste aller verfügbaren Audio-Eingabegeräte */
  available: MediaDeviceInfo[];
  /**
   * true, sobald das gespeicherte Mikrofon (Favorit/zuletzt genutzt) beim
   * App-Start geladen und angewendet wurde. Der VAD-Prewarm wartet darauf, sonst
   * öffnet er im Startmoment noch das Standardgerät (deviceId=null) und muss bei
   * der anschließenden Geräte-Auflösung wieder verworfen werden.
   */
  deviceReady: boolean;
  /** Mikrofon auswählen (null = Standard) */
  selectDevice: (deviceId: string | null) => void;
  /** Geräteliste neu einlesen (gibt die Liste der Audio-Input-Geräte zurück) */
  refreshDevices: () => Promise<MediaDeviceInfo[]>;
  /**
   * Erzeugt einen MediaStream mit dem ausgewählten Mikrofon.
   * Optional können zusätzliche Audio-Constraints (z.B. sampleRate) übergeben werden.
   */
  getStream: (extraConstraints?: MediaTrackConstraints) => Promise<MediaStream>;
  /** deviceId des favorisierten Mikrofons (null = kein Favorit) */
  favoriteDeviceId: string | null;
  /** Favorit setzen / entfernen */
  setFavoriteDeviceId: (deviceId: string | null) => void;
  /**
   * Mikrofon-Stream kurz öffnen und wieder schließen, damit der USB-Treiber
   * des Geräts „warm“ ist. Nordic-USB-Mikrofone brauchen beim ersten
   * getUserMedia() oft 200–800 ms, bis tatsächlich Audiodaten fließen.
   * Ein Prewarm verhindert, dass das erste gesprochene Wort abgeschnitten wird.
   */
  prewarmMic: () => Promise<void>;
  /**
   * Weckt den AudioContext der Software-Verstaerker-Kette (audioCtxRef) explizit
   * auf und meldet, ob er danach wirklich laeuft. Dieser Context erzeugt den
   * `dest.stream`, den der VAD aufnimmt. Ist er suspendiert (Chrome-Autoplay-
   * Policy ausserhalb einer Nutzer-Geste), liefert der Stream STILLE -> der VAD
   * erhaelt Frames, aber nur Nullen: Pegel bleibt 0, keine Spracherkennung,
   * obwohl der Record-Knopf aktiv ist. Der Keydown-Handler allein reicht nicht,
   * weil HID-Record-Tasten per WebSocket als Synthetic Event ankommen und KEIN
   * echtes Keydown ausloesen.
   *
   * Rueckgabe: true = Context laeuft, false = weiterhin suspendiert. Bei false
   * liefert getStream() den ungeboosteten Roh-Stream statt eines stummen
   * dest.stream – Audio ist dann garantiert, nur ohne Software-Boost.
   */
  resumeMicContext: () => Promise<boolean>;
  /**
   * Software-Boost aktiv? Wenn ja, wird das Mikrofon um BOOST_GAIN (2×)
   * verstärkt. Hilft bei Mikrofonen, die systemseitig sehr leise aufnehmen
   * und bei denen sich in den Betriebssystem-Einstellungen nichts mehr
   * erhöhen lässt. Wirkt in allen Aufnahmemodi und im Pegel-Meter.
   * Die Einstellung wird pro Mikrofon-Gerät (arbeitsplatzspezifisch) gemerkt.
   */
  micBoost: boolean;
  /** Boost ein-/ausschalten. Wird pro Gerät dauerhaft gespeichert. */
  setMicBoost: (enabled: boolean) => void;
}

const MicrophoneContext = createContext<MicrophoneContextValue>({
  deviceId: null,
  deviceLabel: 'Standard-Mikrofon',
  available: [],
  deviceReady: false,
  selectDevice: () => {},
  refreshDevices: async () => [] as MediaDeviceInfo[],
  getStream: async () => { throw new Error('Not initialized'); },
  favoriteDeviceId: null,
  setFavoriteDeviceId: () => {},
  prewarmMic: async () => {},
  resumeMicContext: async () => false,
  micBoost: false,
  setMicBoost: () => {},
});

export function MicrophoneProvider({ children }: { children: React.ReactNode }) {
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [deviceLabel, setDeviceLabel] = useState('Standard-Mikrofon');
  const [available, setAvailable] = useState<MediaDeviceInfo[]>([]);
  const [deviceReady, setDeviceReady] = useState(false);
  const [favoriteDeviceId, setFavoriteDeviceIdState] = useState<string | null>(null);
  const [micBoost, setMicBoostState] = useState(false);
  const hasRequestedPermission = useRef(false);
  const deviceIdRef = useRef<string | null>(null);
  const favoriteDeviceIdRef = useRef<string | null>(null);
  const micBoostRef = useRef(false);
  // Gemeinsamer AudioContext + aktive Verstärker-Ketten. Bei AKTIVEM Boost:
  // (source -> gain -> limiter -> dest) – der Limiter (DynamicsCompressor)
  // verhindert Clipping, ohne ihn multipliziert der Gain die Samples unbegrenzt,
  // laute Anteile laufen über [-1,1] hinaus und werden beim Encoding hart
  // abgeschnitten -> Verzerrung -> Whisper halluziniert. Bei DEAKTIVIERTEM Boost
  // wird die Kette komplett umgangen (source -> dest): KEINE Lautstärke-
  // Kompression und KEINE Normalisierung durch den Limiter.
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeChainsRef = useRef<Set<{ raw: MediaStream; source: MediaStreamAudioSourceNode; gain: GainNode; limiter: DynamicsCompressorNode; dest: MediaStreamAudioDestinationNode; boosted: boolean }>>(new Set());

  micBoostRef.current = micBoost;

  // Refs immer aktuell halten für devicechange-Handler
  deviceIdRef.current = deviceId;
  favoriteDeviceIdRef.current = favoriteDeviceId;

  // Geräteliste neu einlesen
  const refreshDevices = useCallback(async (): Promise<MediaDeviceInfo[]> => {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const audioInputs = devices.filter(d => d.kind === 'audioinput');
      setAvailable(audioInputs);
      return audioInputs;
    } catch (err) {
      console.warn('[MicrophoneContext] enumerateDevices fehlgeschlagen:', err);
      return [];
    }
  }, []);

  // Einmalig eine Mikrofon-Permission anfordern, damit Geräte-Labels sichtbar werden
  const ensurePermission = useCallback(async () => {
    if (hasRequestedPermission.current) return;
    hasRequestedPermission.current = true;
    try {
      // Ist die Berechtigung schon erteilt, KEIN zusätzliches getUserMedia
      // öffnen: Ein zweiter Open/Close-Zyklus kann auf manchen USB-Audio-Geräten
      // den bereits laufenden (Prewarm-)Stream kurz aussetzen – der erste
      // Record-Druck startet dann mit einem stummen Gerät. Die Labels sind bei
      // erteilter Berechtigung auch ohne diesen Aufruf verfügbar.
      let granted = false;
      try {
        const status = await navigator.permissions?.query?.({ name: 'microphone' as PermissionName });
        granted = status?.state === 'granted';
      } catch { /* Permissions-API nicht verfügbar → normal anfordern */ }
      if (!granted) {
        const temp = await navigator.mediaDevices.getUserMedia({ audio: true });
        temp.getTracks().forEach(t => t.stop());
      }
      await refreshDevices();
    } catch {
      // Permission verweigert – Labels bleiben leer, das ist okay
    }
  }, [refreshDevices]);

  // Mikrofon auswählen
  const selectDevice = useCallback((newDeviceId: string | null) => {
    setDeviceId(newDeviceId);

    // Anzeigename ermitteln
    if (newDeviceId) {
      const dev = available.find(d => d.deviceId === newDeviceId);
      setDeviceLabel(dev?.label || 'Unbekanntes Mikrofon');
    } else {
      setDeviceLabel('Standard-Mikrofon');
    }

    // Auswahl merken
    try {
      if (newDeviceId) {
        localStorage.setItem('schreibdienst:micDeviceId', newDeviceId);
      } else {
        localStorage.removeItem('schreibdienst:micDeviceId');
      }
    } catch { /* ignore */ }
  }, [available]);

  // Favorit setzen / entfernen
  const setFavoriteDeviceId = useCallback((newFavorite: string | null) => {
    setFavoriteDeviceIdState(newFavorite);
    try {
      if (newFavorite) {
        localStorage.setItem('schreibdienst:micFavoriteDeviceId', newFavorite);
      } else {
        localStorage.removeItem('schreibdienst:micFavoriteDeviceId');
      }
    } catch { /* ignore */ }
  }, []);

  // Feste Verstärkung, wenn der Boost aktiv ist.
  const BOOST_GAIN = 2;

  // localStorage-Key pro Gerät (arbeitsplatzspezifisch). Standard-Gerät (null)
  // nutzt einen eigenen Key.
  const boostKeyFor = (id: string | null) =>
    `schreibdienst:micBoost:${id ?? '__default__'}`;

  // Routing live auf alle aktiven Ketten anwenden:
  // - Boost AN  -> source -> gain (×2) -> limiter -> dest (Kompression/Normalisierung)
  // - Boost AUS -> source -> dest (trocken, ohne jegliche Kompression/Normalisierung)
  const applyBoostToChains = useCallback((enabled: boolean) => {
    activeChainsRef.current.forEach(chain => {
      try { chain.source.disconnect(); } catch { /* ignore */ }
      try { chain.gain.disconnect(); } catch { /* ignore */ }
      try { chain.limiter.disconnect(); } catch { /* ignore */ }
      try {
        if (enabled) {
          chain.gain.gain.value = BOOST_GAIN;
          chain.source.connect(chain.gain);
          chain.gain.connect(chain.limiter);
          chain.limiter.connect(chain.dest);
        } else {
          chain.gain.gain.value = 1;
          chain.source.connect(chain.dest);
        }
        chain.boosted = enabled;
      } catch { /* ignore */ }
    });
  }, []);

  const setMicBoost = useCallback((enabled: boolean) => {
    setMicBoostState(enabled);
    micBoostRef.current = enabled;
    applyBoostToChains(enabled);
    // Regler-Bedienung ist eine Nutzerinteraktion → AudioContext aufwecken,
    // damit die Verstärker-Kette sofort Audio durchlässt.
    if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => { /* ignore */ });
    }
    try {
      if (enabled) localStorage.setItem(boostKeyFor(deviceIdRef.current), '1');
      else localStorage.removeItem(boostKeyFor(deviceIdRef.current));
    } catch { /* ignore */ }
  }, [applyBoostToChains]);

  // Beim Wechsel des Mikrofons den für dieses Gerät gespeicherten Boost laden
  // und auf laufende Ketten anwenden. Speichert selbst nichts (sonst würde ein
  // Ladevorgang den alten Wert überschreiben).
  useEffect(() => {
    let enabled = false;
    try {
      enabled = localStorage.getItem(boostKeyFor(deviceId)) === '1';
    } catch { /* ignore */ }
    setMicBoostState(enabled);
    micBoostRef.current = enabled;
    applyBoostToChains(enabled);
  }, [deviceId, applyBoostToChains]);

  // AudioContext bei jeder Nutzerinteraktion aufwecken. Der Record-Start ist
  // immer ein Klick oder Hotkey (F9), also eine Geste – so ist der Context
  // garantiert running, bevor Audio durch die Verstärker-Kette fließen muss.
  useEffect(() => {
    const resume = () => {
      const ctx = audioCtxRef.current;
      if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => { /* ignore */ });
    };
    window.addEventListener('pointerdown', resume);
    window.addEventListener('keydown', resume);
    return () => {
      window.removeEventListener('pointerdown', resume);
      window.removeEventListener('keydown', resume);
    };
  }, []);

  // Stream mit dem ausgewählten Gerät erzeugen.
  // Der Roh-Stream wird durch die Verstärker-Kette geschleift, damit die
  // Software-Verstärkung (micBoost) live auf alle laufenden Aufnahmen wirken
  // kann – auch wenn der Stream bereits vor dem Ändern des Reglers geholt
  // wurde (z.B. VAD-Prewarm). Nur bei AKTIVEM Boost läuft das Signal durch
  // Gain + Limiter (Kompression/Normalisierung); bei deaktiviertem Boost wird
  // die Kette komplett umgangen (source -> dest) und das Audio bleibt
  // unkomprimiert und unnormalisiert.
  const getStream = useCallback(async (extraConstraints?: MediaTrackConstraints): Promise<MediaStream> => {
    const constraints: MediaTrackConstraints = {
      ...(extraConstraints || {}),
    };
    if (deviceId) {
      constraints.deviceId = { exact: deviceId };
    }
    const raw = await navigator.mediaDevices.getUserMedia({ audio: constraints });

    try {
      const Ctor = window.AudioContext || (window as any).webkitAudioContext;
      if (!audioCtxRef.current) audioCtxRef.current = new Ctor();
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') { try { void ctx.resume(); } catch { /* ignore */ } }
      // Hinweis: Die Kette wird auch bei suspendiertem Context aufgebaut. Der
      // Record-Start ist immer eine Nutzerinteraktion (Klick/F9), die den
      // Context über den pointerdown/keydown-Handler aufweckt – spätestens dann
      // fließt Audio durch die Kette mit dem aktuell eingestellten Gain.

      const source = ctx.createMediaStreamSource(raw);
      const gainNode = ctx.createGain();
      gainNode.gain.value = BOOST_GAIN;
      // Limiter: begrenzt die Ausgabe auf ~0 dBFS, damit die Verstärkung nicht
      // clippt. threshold knapp unter der vollen Skala, knee flach, ratio hoch,
      // attack/release kurz – hebt leise Sprache an, fängt laute Spitzen ab.
      // Wird NUR bei aktivem Boost eingeschleift (siehe Routing unten), sonst
      // bleibt das Signal komplett unkomprimiert/unnormalisiert.
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -3;   // dBFS – greift kurz vor Clipping
      limiter.knee.value = 6;         // weicher Übergang in die Begrenzung
      limiter.ratio.value = 20;       // starke Kompression oberhalb threshold
      limiter.attack.value = 0.003;   // 3 ms – schnell genug gegen Peaks
      limiter.release.value = 0.1;    // 100 ms
      const dest = ctx.createMediaStreamDestination();
      // Routing anhand des Boost-Zustands: boost=AUS -> trocken (source->dest,
      // ohne Kompression/Normalisierung), boost=AN -> source->gain->limiter->dest.
      if (micBoostRef.current) {
        source.connect(gainNode);
        gainNode.connect(limiter);
        limiter.connect(dest);
      } else {
        source.connect(dest);
      }

      const chain = { raw, source, gain: gainNode, limiter, dest, boosted: micBoostRef.current };
      activeChainsRef.current.add(chain);

      // Wenn der Konsument den verstärkten Stream stoppt (track.stop() -> 'ended'),
      // die Kette abbauen und den Roh-Mikrofon-Track freigeben.
      const boostedTrack = dest.stream.getAudioTracks()[0];
      if (boostedTrack) {
        boostedTrack.addEventListener('ended', () => {
          try { source.disconnect(); gainNode.disconnect(); limiter.disconnect(); } catch { /* ignore */ }
          raw.getTracks().forEach(t => t.stop());
          activeChainsRef.current.delete(chain);
        });
      }

      // Nur dann den verstaerkten Stream zurueckgeben, wenn der AudioContext
      // wirklich rendert. Ein suspendierter Context liefert auf dest.stream
      // reine Stille: der VAD bekommt zwar Frames, aber der Pegel bleibt 0 und
      // es wird nichts erkannt – genau das intermittierende Startup-Problem.
      // In dem Fall den ROHEN Stream zurueckgeben, damit Audio garantiert
      // ankommt. Der Software-Boost greift wieder, sobald der Context durch
      // eine echte Nutzer-Geste laeuft (ensureWarmStream baut dann neu auf).
      if (ctx.state === 'running') {
        return dest.stream;
      }
      console.warn('[MicrophoneContext] Verstaerker-AudioContext nicht aktiv - nutze Roh-Stream ohne Software-Boost');
      return raw;
    } catch {
      // Bei Problemen (z.B. AudioContext nicht verfügbar) auf den Roh-Stream zurückfallen.
      return raw;
    }
  }, [deviceId]);

  // Weckt den AudioContext der Verstaerker-Kette zuverlaessig auf (await statt
  // fire-and-forget) und meldet, ob er danach laeuft. Wird vom VAD-Start
  // (Record-Klick/F9/HID) aufgerufen, damit der aufgenommene dest.stream nicht
  // durch einen suspendierten Context zu Stille wird. Siehe Interface-Doku von
  // resumeMicContext.
  const resumeMicContext = useCallback(async (): Promise<boolean> => {
    const ctx = audioCtxRef.current;
    if (!ctx) return false;
    if (ctx.state !== 'running') {
      try { await ctx.resume(); } catch { /* ignore – naechste Geste versucht erneut */ }
    }
    return ctx.state === 'running';
  }, []);

  // Mikrofon-Prewarm: Stream kurz öffnen und halten, damit USB-Treiber
  // (insbesondere Nordic VID=0x1915) Zeit haben, ihre Audio-Pipeline zu
  // initialisieren. Ohne Prewarm fehlen beim ersten getUserMedia-Aufruf
  // oft die ersten 200-800 ms Audio – das erste gesprochene Wort wird
  // dann unvollständig oder gar nicht transkribiert.
  const prewarmMic = useCallback(async () => {
    try {
      const stream = await getStream({
        channelCount: 1,
        echoCancellation: true,
        autoGainControl: true,
        noiseSuppression: true,
      });
      // 500 ms warten, damit die USB-Audio-Pipeline stabil Daten liefert
      await new Promise(r => setTimeout(r, 500));
      stream.getTracks().forEach(t => t.stop());
    } catch { /* Prewarm ist optional – bei Fehler keine Fehlermeldung */ }
  }, [getStream]);

  // Initialisierung
  useEffect(() => {
    const init = async () => {
      // Gespeicherte Einstellungen laden
      let savedDeviceId: string | null = null;
      let savedFavoriteId: string | null = null;
      try {
        savedDeviceId = localStorage.getItem('schreibdienst:micDeviceId');
        savedFavoriteId = localStorage.getItem('schreibdienst:micFavoriteDeviceId');
      } catch { /* ignore */ }

      const devices = await refreshDevices();

      // Zuerst: Favorit setzen (damit der devicechange-Handler später
      // darauf reagieren kann, auch wenn das Gerät noch nicht da ist)
      if (savedFavoriteId) {
        setFavoriteDeviceIdState(savedFavoriteId);
      }

      // Auswahl priorisieren: Favorit > zuletzt genutztes Mikrofon
      if (savedFavoriteId && devices.some(d => d.deviceId === savedFavoriteId)) {
        // Favorit ist verfügbar → automatisch auswählen
        setDeviceId(savedFavoriteId);
        const dev = devices.find(d => d.deviceId === savedFavoriteId);
        if (dev?.label) setDeviceLabel(dev.label);
      } else if (savedDeviceId) {
        // Kein Favorit oder nicht verfügbar → zuletzt genutztes wiederherstellen
        const stillExists = devices.some(d => d.deviceId === savedDeviceId);
        if (stillExists) {
          setDeviceId(savedDeviceId);
          const dev = devices.find(d => d.deviceId === savedDeviceId);
          if (dev?.label) setDeviceLabel(dev.label);
        }
      }
      // Erst jetzt signalisieren, dass die Gerätewahl steht. Der VAD-Prewarm
      // haengt daran, damit er mit dem RICHTIGEN Mikrofon vorwaermt (sonst
      // oeffnet er das Standardgeraet und wird danach verworfen -> geraet ist
      // beim ersten Record-Druck kalt, die ersten ~2s Audio fehlen).
      setDeviceReady(true);
    };
    init();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auf devicechange-Events horchen (z.B. USB-Mikrofon ein-/ausstecken)
  useEffect(() => {
    const handleDeviceChange = () => {
      refreshDevices().then(() => {
        // Wenn Favorit gesetzt ist und jetzt verfügbar ist, automatisch umschalten
        const favId = favoriteDeviceIdRef.current;
        if (favId) {
          navigator.mediaDevices.enumerateDevices().then(devices => {
            const audioInputs = devices.filter(d => d.kind === 'audioinput');
            const favoriteAvailable = audioInputs.some(d => d.deviceId === favId);
            if (favoriteAvailable) {
              setDeviceId(favId);
              const dev = audioInputs.find(d => d.deviceId === favId);
              setDeviceLabel(dev?.label || 'Favorit');
            } else if (deviceIdRef.current === favId) {
              // Favorit wurde abgesteckt → zurück auf Standard
              setDeviceId(null);
              setDeviceLabel('Standard-Mikrofon');
            }
          });
        }
      });
    };
    navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange);
    return () => navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange);
  }, [refreshDevices]);

  // Einmalig Permission anfordern (nach 1,5s Verzögerung, damit UI schon da ist)
  useEffect(() => {
    const timer = setTimeout(() => { ensurePermission(); }, 1500);
    return () => clearTimeout(timer);
  }, [ensurePermission]);

  return (
    <MicrophoneContext.Provider value={{
      deviceId,
      deviceLabel,
      available,
      deviceReady,
      selectDevice,
      refreshDevices,
      getStream,
      favoriteDeviceId,
      setFavoriteDeviceId,
      prewarmMic,
      resumeMicContext,
      micBoost,
      setMicBoost,
    }}>
      {children}
    </MicrophoneContext.Provider>
  );
}

export function useMicrophone(): MicrophoneContextValue {
  return useContext(MicrophoneContext);
}
