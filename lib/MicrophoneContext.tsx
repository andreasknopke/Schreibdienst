'use client';
import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from 'react';

interface MicrophoneContextValue {
  /** Aktuelle deviceId (null = System-Standard) */
  deviceId: string | null;
  /** Anzeigename des aktuellen Mikrofons */
  deviceLabel: string;
  /** Liste aller verfügbaren Audio-Eingabegeräte */
  available: MediaDeviceInfo[];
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
   * Aktueller Software-Verstärkungsfaktor (Gain) für das Mikrofon.
   * 1 = unverändert. Hilft bei Mikrofonen, die systemseitig sehr leise
   * aufnehmen und bei denen sich in den Betriebssystem-Einstellungen nichts
   * mehr erhöhen lässt. Wirkt in allen Aufnahmemodi und im Pegel-Meter.
   */
  micGain: number;
  /** Software-Verstärkung setzen (1..4). Wird dauerhaft gespeichert. */
  setMicGain: (gain: number) => void;
}

const MicrophoneContext = createContext<MicrophoneContextValue>({
  deviceId: null,
  deviceLabel: 'Standard-Mikrofon',
  available: [],
  selectDevice: () => {},
  refreshDevices: async () => [] as MediaDeviceInfo[],
  getStream: async () => { throw new Error('Not initialized'); },
  favoriteDeviceId: null,
  setFavoriteDeviceId: () => {},
  prewarmMic: async () => {},
  micGain: 1,
  setMicGain: () => {},
});

export function MicrophoneProvider({ children }: { children: React.ReactNode }) {
  const [deviceId, setDeviceId] = useState<string | null>(null);
  const [deviceLabel, setDeviceLabel] = useState('Standard-Mikrofon');
  const [available, setAvailable] = useState<MediaDeviceInfo[]>([]);
  const [favoriteDeviceId, setFavoriteDeviceIdState] = useState<string | null>(null);
  const [micGain, setMicGainState] = useState(1);
  const hasRequestedPermission = useRef(false);
  const deviceIdRef = useRef<string | null>(null);
  const favoriteDeviceIdRef = useRef<string | null>(null);
  const micGainRef = useRef(1);
  // Gemeinsamer AudioContext + aktive Verstärker-Ketten
  // (source -> gain -> limiter -> dest), damit der Gain live auf alle
  // laufenden Aufnahmen wirken kann. Der Limiter (DynamicsCompressor) verhindert
  // Clipping: ohne ihn multipliziert der Gain die Samples unbegrenzt, laute
  // Anteile laufen über [-1,1] hinaus und werden beim Encoding hart abgeschnitten
  // -> Verzerrung -> Whisper halluziniert (z.B. russische Texte / "[nicht
  // verstanden]"). Der Limiter hebt leise Sprache an, ohne die Spitzen clippen zu
  // lassen.
  const audioCtxRef = useRef<AudioContext | null>(null);
  const activeChainsRef = useRef<Set<{ raw: MediaStream; source: MediaStreamAudioSourceNode; gain: GainNode; limiter: DynamicsCompressorNode; dest: MediaStreamAudioDestinationNode }>>(new Set());

  micGainRef.current = micGain;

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
      const temp = await navigator.mediaDevices.getUserMedia({ audio: true });
      temp.getTracks().forEach(t => t.stop());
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

  // Verstärkung live auf alle aktiven Ketten anwenden
  const applyGainToChains = useCallback((gain: number) => {
    activeChainsRef.current.forEach(chain => {
      try { chain.gain.gain.value = gain; } catch { /* ignore */ }
    });
  }, []);

  const setMicGain = useCallback((gain: number) => {
    const clamped = Math.max(1, Math.min(4, gain));
    setMicGainState(clamped);
    micGainRef.current = clamped;
    applyGainToChains(clamped);
    // Regler-Bedienung ist eine Nutzerinteraktion → AudioContext aufwecken,
    // damit die Verstärker-Kette sofort Audio durchlässt.
    if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => { /* ignore */ });
    }
    try {
      if (clamped > 1) localStorage.setItem('schreibdienst:micGain', String(clamped));
      else localStorage.removeItem('schreibdienst:micGain');
    } catch { /* ignore */ }
  }, [applyGainToChains]);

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
  // Der Roh-Stream wird immer durch eine GainNode geschleift, damit die
  // Software-Verstärkung (micGain) live auf alle laufenden Aufnahmen wirken
  // kann – auch wenn der Stream bereits vor dem Ändern des Reglers geholt
  // wurde (z.B. VAD-Prewarm). Bei micGain === 1 ist die Kette transparent
  // (gain = 1) und damit akustisch unverändert.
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
      gainNode.gain.value = micGainRef.current;
      // Limiter: begrenzt die Ausgabe auf ~0 dBFS, damit die Verstärkung nicht
      // clippt. threshold knapp unter der vollen Skala, knee flach, ratio hoch,
      // attack/release kurz – hebt leise Sprache an, fängt laute Spitzen ab.
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -3;   // dBFS – greift kurz vor Clipping
      limiter.knee.value = 6;         // weicher Übergang in die Begrenzung
      limiter.ratio.value = 20;       // starke Kompression oberhalb threshold
      limiter.attack.value = 0.003;   // 3 ms – schnell genug gegen Peaks
      limiter.release.value = 0.1;    // 100 ms
      const dest = ctx.createMediaStreamDestination();
      source.connect(gainNode);
      gainNode.connect(limiter);
      limiter.connect(dest);

      const chain = { raw, source, gain: gainNode, limiter, dest };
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

      return dest.stream;
    } catch {
      // Bei Problemen (z.B. AudioContext nicht verfügbar) auf den Roh-Stream zurückfallen.
      return raw;
    }
  }, [deviceId]);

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
        const savedGain = parseFloat(localStorage.getItem('schreibdienst:micGain') || '');
        if (!Number.isNaN(savedGain) && savedGain > 1) {
          const clamped = Math.max(1, Math.min(4, savedGain));
          setMicGainState(clamped);
          micGainRef.current = clamped;
        }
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
      selectDevice,
      refreshDevices,
      getStream,
      favoriteDeviceId,
      setFavoriteDeviceId,
      prewarmMic,
      micGain,
      setMicGain,
    }}>
      {children}
    </MicrophoneContext.Provider>
  );
}

export function useMicrophone(): MicrophoneContextValue {
  return useContext(MicrophoneContext);
}
