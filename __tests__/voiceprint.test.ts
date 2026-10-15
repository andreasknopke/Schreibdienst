/**
 * Tests fuer die Voiceprint-Persistenz und die zugehoerige API-Route.
 *
 * Die Persistenz ist der einzige Ort, an dem ein Stimmprofil die Sitzung
 * uebersteht. Fehler hier fallen nicht als Fehler auf, sondern als Gate, das
 * "irgendwie nicht greift" – deshalb pruefen diese Tests die harte Kante:
 * Dimension, Ueberschreiben, Loeschen und kaputte Alteintraege.
 */

jest.mock('@/lib/db', () => ({
  getPoolForRequest: jest.fn(),
}));

jest.mock('@/lib/usersDb', () => ({
  authenticateUserWithRequest: jest.fn(),
}));

jest.mock('@/lib/apiHelpers', () => {
  const actual = jest.requireActual('@/lib/apiHelpers');
  return { ...actual };
});

import { getPoolForRequest } from '@/lib/db';
import { authenticateUserWithRequest } from '@/lib/usersDb';
import {
  getVoiceprintForUser,
  saveVoiceprintForUser,
  VOICEPRINT_DIM,
} from '@/lib/voiceprint';
import { GET, PUT, DELETE } from '@/app/api/voiceprint/route';

const mockGetPool = getPoolForRequest as jest.Mock;
const mockAuth = authenticateUserWithRequest as jest.Mock;

/**
 * MySQL-ahnliches Fake-Pool.
 *
 * Hantiert gegenueber `execute` und merkt sich die config-Zeilen, damit das
 * Zusammenspiel von INSERT ... ON DUPLICATE KEY UPDATE und DELETE ueberpruefbar
 * bleibt, ohne eine echte Datenbank zu benoetigen.
 */
function fakePool(initial: Record<string, unknown> = {}) {
  const store = new Map<string, string>(
    Object.entries(initial).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)])
  );
  const executed: { sql: string; params: unknown[] }[] = [];
  return {
    store,
    executed,
    async execute(sql: string, params: unknown[] = []) {
      executed.push({ sql, params });
      const trimmed = sql.trim();
      if (/^SELECT/i.test(trimmed)) {
        const key = params[0] as string;
        const value = store.get(key);
        return [value === undefined ? [] : [{ config_value: value }]];
      }
      if (/^DELETE/i.test(trimmed)) {
        store.delete(params[0] as string);
        return [{ affectedRows: 1 }];
      }
      if (/^INSERT/i.test(trimmed)) {
        store.set(params[0] as string, params[1] as string);
        return [{ affectedRows: 1 }];
      }
      throw new Error(`Unbekanntes SQL im Fake-Pool: ${trimmed.slice(0, 30)}`);
    },
  };
}

function embedding(seed: number): number[] {
  return Array.from({ length: VOICEPRINT_DIM }, (_, i) => ((seed + i) % 97) / 100);
}

function requestWith(auth: string | null, dbToken?: string) {
  const headers = new Headers();
  if (auth) headers.set('Authorization', auth);
  if (dbToken) headers.set('x-db-token', dbToken);
  return { headers } as any;
}

const VALID_BASIC = 'Basic ' + Buffer.from('user:pass').toString('base64');

beforeEach(() => {
  jest.clearAllMocks();
});

describe('voiceprint-Persistenz', () => {
  it('legt ein Profil pro Nutzer unter dem config-Schluessel ab', async () => {
    const pool = fakePool();
    mockGetPool.mockResolvedValue(pool);
    await saveVoiceprintForUser(requestWith(null), 'Klinke', {
      embedding: embedding(1),
      samplesUsed: 3,
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
    const key = [...pool.store.keys()][0];
    expect(key).toBe('user_voiceprint:klinke');
    const saved = JSON.parse(pool.store.get(key)!);
    expect(saved.embedding).toHaveLength(VOICEPRINT_DIM);
    expect(saved.samplesUsed).toBe(3);
  });

  it('laesst den Nutzername unabhaengig von der Grossschreibung', async () => {
    const pool = fakePool();
    mockGetPool.mockResolvedValue(pool);
    await saveVoiceprintForUser(requestWith(null), 'Klinke', {
      embedding: embedding(2),
      samplesUsed: 1,
      updatedAt: 'x',
    });
    expect(pool.store.has('user_voiceprint:klinke')).toBe(true);
    const found = await getVoiceprintForUser(requestWith(null), 'KLINKE');
    expect(found?.samplesUsed).toBe(1);
  });

  it('ueberschreibt ein vorhandenes Profil, statt es zu verdoppeln', async () => {
    const pool = fakePool();
    mockGetPool.mockResolvedValue(pool);
    await saveVoiceprintForUser(requestWith(null), 'a', {
      embedding: embedding(1), samplesUsed: 1, updatedAt: 'alt',
    });
    await saveVoiceprintForUser(requestWith(null), 'a', {
      embedding: embedding(5), samplesUsed: 3, updatedAt: 'neu',
    });
    const rec = await getVoiceprintForUser(requestWith(null), 'a');
    expect(rec?.samplesUsed).toBe(3);
    expect(rec?.updatedAt).toBe('neu');
    expect(pool.store.size).toBe(1);
  });

  it('weist eine falsche Dimension ab, bevor sie in die Datei kommt', async () => {
    const pool = fakePool();
    mockGetPool.mockResolvedValue(pool);
    await expect(
      saveVoiceprintForUser(requestWith(null), 'a', {
        embedding: embedding(1).slice(0, 10),
        samplesUsed: 1,
        updatedAt: 'x',
      })
    ).rejects.toThrow(/256/);
    expect(pool.store.size).toBe(0);
  });

  it('loescht bei leeren Embedding', async () => {
    const pool = fakePool();
    mockGetPool.mockResolvedValue(pool);
    await saveVoiceprintForUser(requestWith(null), 'a', {
      embedding: embedding(1), samplesUsed: 1, updatedAt: 'x',
    });
    await saveVoiceprintForUser(requestWith(null), 'a', null);
    expect(pool.store.size).toBe(0);
    expect(await getVoiceprintForUser(requestWith(null), 'a')).toBeUndefined();
  });

  it('laesst kappte Alteintraege wie "kein Profil" wirken', async () => {
    const pool = fakePool({ 'user_voiceprint:a': JSON.stringify({ embedding: [1, 2, 3] }) });
    mockGetPool.mockResolvedValue(pool);
    expect(await getVoiceprintForUser(requestWith(null), 'a')).toBeUndefined();
  });

  it('wirft bei unlesbarem Eintrag, statt ihn fuer "kein Profil" auszugeben', async () => {
    const pool = fakePool({ 'user_voiceprint:a': '{kein json' });
    mockGetPool.mockResolvedValue(pool);
    await expect(getVoiceprintForUser(requestWith(null), 'a')).rejects.toThrow();
  });

  it('laesst einen DB-Fehler beim Lesen als Fehler stehen', async () => {
    // "Profil nicht abfragbar" und "noch kein Profil" sind zwei Antworten.
    // Die fruehere Fassung fing alles ab und lieferte undefined – die Seite
    // schickte den Nutzer daraufhin zurueck in die Einlernphase, obwohl sein
    // Profil in der Datenbank stand.
    mockGetPool.mockRejectedValue(new Error('DB down'));
    await expect(getVoiceprintForUser(requestWith(null), 'a')).rejects.toThrow('DB down');
  });
});

describe('GET /api/voiceprint', () => {
  it('liefert hasProfile:false, wenn nichts angelegt ist', async () => {
    mockGetPool.mockResolvedValue(fakePool());
    mockAuth.mockResolvedValue({ success: true, user: { username: 'a' } });
    const res = await GET(requestWith(VALID_BASIC));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hasProfile: false });
  });

  it('liefert Profil samt Metadaten', async () => {
    const pool = fakePool();
    mockGetPool.mockResolvedValue(pool);
    mockAuth.mockResolvedValue({ success: true, user: { username: 'a' } });
    await saveVoiceprintForUser(requestWith(null), 'a', {
      embedding: embedding(7), samplesUsed: 3, updatedAt: '2026-02-02T00:00:00.000Z',
    });
    const body = await (await GET(requestWith(VALID_BASIC))).json();
    expect(body.hasProfile).toBe(true);
    expect(body.embedding).toHaveLength(VOICEPRINT_DIM);
    expect(body.samplesUsed).toBe(3);
  });

  it('weist ohne Authentifizierung zurueck', async () => {
    mockGetPool.mockResolvedValue(fakePool());
    const res = await GET(requestWith(null));
    expect(res.status).toBe(401);
  });

  it('weist falsche Zugangsdaten zurueck', async () => {
    mockGetPool.mockResolvedValue(fakePool());
    mockAuth.mockResolvedValue({ success: false });
    const res = await GET(requestWith(VALID_BASIC));
    expect(res.status).toBe(401);
  });
});

describe('PUT /api/voiceprint', () => {
  function putRequest(body: unknown) {
    return {
      headers: new Headers({ Authorization: VALID_BASIC }),
      json: async () => body,
    } as any;
  }

  it('legt ein guendes Profil mit Abtatzahl an', async () => {
    const pool = fakePool();
    mockGetPool.mockResolvedValue(pool);
    mockAuth.mockResolvedValue({ success: true, user: { username: 'a' } });
    const res = await PUT(putRequest({ embedding: embedding(1), samplesUsed: 3 }));
    expect(res.status).toBe(200);
    const rec = await getVoiceprintForUser(requestWith(null), 'a');
    expect(rec?.samplesUsed).toBe(3);
  });

  it('lehnt ein zu kurzes Profil mit 400 ab', async () => {
    const pool = fakePool();
    mockGetPool.mockResolvedValue(pool);
    mockAuth.mockResolvedValue({ success: true, user: { username: 'a' } });
    const res = await PUT(putRequest({ embedding: [1, 2, 3], samplesUsed: 1 }));
    expect(res.status).toBe(400);
    expect(pool.store.size).toBe(0);
  });

  it('lehnt nicht endliche Werte mit 400 ab', async () => {
    mockGetPool.mockResolvedValue(fakePool());
    mockAuth.mockResolvedValue({ success: true, user: { username: 'a' } });
    const bad = embedding(1);
    bad[4] = NaN;
    const res = await PUT(putRequest({ embedding: bad, samplesUsed: 1 }));
    expect(res.status).toBe(400);
  });

  it('lehnt einen kappten Koerper mit 400 ab, statt zu stuerzen', async () => {
    mockGetPool.mockResolvedValue(fakePool());
    mockAuth.mockResolvedValue({ success: true, user: { username: 'a' } });
    const req = {
      headers: new Headers({ Authorization: VALID_BASIC }),
      json: async () => { throw new Error('kein JSON'); },
    } as any;
    expect((await PUT(req)).status).toBe(400);
  });

  it('setzt samplesUsed auf 1, wenn der Aufrufer es wegsaegt', async () => {
    mockGetPool.mockResolvedValue(fakePool());
    mockAuth.mockResolvedValue({ success: true, user: { username: 'a' } });
    await PUT(putRequest({ embedding: embedding(1) }));
    const rec = await getVoiceprintForUser(requestWith(null), 'a');
    expect(rec?.samplesUsed).toBe(1);
  });
});

describe('DELETE /api/voiceprint', () => {
  it('entfernt das Profil', async () => {
    const pool = fakePool();
    mockGetPool.mockResolvedValue(pool);
    mockAuth.mockResolvedValue({ success: true, user: { username: 'a' } });
    await saveVoiceprintForUser(requestWith(null), 'a', {
      embedding: embedding(1), samplesUsed: 1, updatedAt: 'x',
    });
    const res = await DELETE(requestWith(VALID_BASIC));
    expect(res.status).toBe(200);
    expect(await getVoiceprintForUser(requestWith(null), 'a')).toBeUndefined();
  });

  it('loescht ohne Profil nicht mehr als die Welt', async () => {
    mockGetPool.mockResolvedValue(fakePool());
    mockAuth.mockResolvedValue({ success: true, user: { username: 'a' } });
    expect((await DELETE(requestWith(VALID_BASIC))).status).toBe(200);
  });

  it('verweigert unauthentifiziertes Loeschen', async () => {
    mockGetPool.mockResolvedValue(fakePool());
    expect((await DELETE(requestWith(null))).status).toBe(401);
  });
});
