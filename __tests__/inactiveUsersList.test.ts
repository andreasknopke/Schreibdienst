/**
 * Verdrahtungstest: nicht aktivierte Benutzer in der Benutzerverwaltung.
 *
 * Diktate können per API (/api/import-dictation) auch für Benutzernamen
 * hochgeladen werden, die noch kein Benutzerkonto haben. Diese „nicht
 * aktiven" Benutzer sollen in der Userliste (Root-Bereich) deutlich markiert
 * werden und sich schnell aktivieren lassen (Passwort vergeben über das
 * bestehende Anlegen-Formular). Da UserManagement eine große Client-
 * Komponente ist und sich nicht isoliert rendern lässt, prüfen wir – wie in
 * configurableTableHeaders.test.ts – direkt den Quelltext auf die
 * entscheidenden Muster.
 */
import { readFileSync } from 'fs';
import { join } from 'path';

const routeSource = readFileSync(join(__dirname, '../app/api/users/route.ts'), 'utf-8');
const usersDbSource = readFileSync(join(__dirname, '../lib/usersDb.ts'), 'utf-8');
const userMgmtSource = readFileSync(join(__dirname, '../components/UserManagement.tsx'), 'utf-8');

describe('API /api/users: liefert nicht aktivierte Benutzer mit', () => {
  it('GET ruft listInactiveUsersWithRequest auf und gibt inactiveUsers aus', () => {
    expect(routeSource).toMatch(/listInactiveUsersWithRequest/);
    expect(routeSource).toMatch(/inactiveUsers/);
  });

  it('Query zählt Diktate pro Username und schließt bestehende Kontos + root aus', () => {
    expect(usersDbSource).toMatch(/COUNT\(\*\) AS dictation_count/);
    expect(usersDbSource).toMatch(/MAX\(d\.created_at\) AS last_dictation_at/);
    // Bestehende Benutzerkontos fliegen raus …
    expect(usersDbSource).toMatch(/NOT IN \(SELECT username FROM users\)/);
    // … root ist ein System-Benutzer ohne users-Zeile und wird nicht gezählt
    expect(usersDbSource).toMatch(/LOWER\(d\.username\) <> 'root'/);
  });
});

describe('UserManagement: nicht aktivierte Benutzer sichtbar und aktivierbar', () => {
  it('lädt inactiveUsers aus der API', () => {
    expect(userMgmtSource).toMatch(/data\.inactiveUsers/);
  });

  it('zeigt sie in einer deutlich markierten Sektion', () => {
    expect(userMgmtSource).toContain('Nicht aktiv');
    // Deutliche Markierung: amber hinterlegt (Sektion + Badge je Zeile)
    expect(userMgmtSource).toMatch(/bg-amber-500/);
    expect(userMgmtSource).toMatch(/border-amber-300/);
  });

  it('bietet Schnellaktivierung: vorbefülltes Anlegen-Formular (Passwort vergeben)', () => {
    expect(userMgmtSource).toMatch(/Zugang anlegen/);
    expect(userMgmtSource).toMatch(/setNewUsername\(username\)/);
    expect(userMgmtSource).toMatch(/setShowCreateForm\(true\)/);
    // Formular-Ref für das Scrollen zur vorbefüllten Maske
    expect(userMgmtSource).toMatch(/ref=\{createFormRef\}/);
  });

  it('wendet den Listenfilter auch auf die nicht aktiven Benutzer an', () => {
    expect(userMgmtSource).toMatch(/filteredInactiveUsers/);
  });
});
