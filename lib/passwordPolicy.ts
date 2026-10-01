/**
 * Zentrale Passwort-Richtlinie für den Schreibdienst.
 *
 * Wird sowohl clientseitig (interaktive Checkliste) als auch serverseitig
 * (Validierung in den API-Routen bzw. lib/usersDb.ts) verwendet.
 *
 * Anforderungen:
 * - Mindestens 12 Zeichen
 * - Groß- und Kleinschreibung (mind. ein Groß- und ein Kleinbuchstabe)
 * - Mindestens eine Zahl
 * - Mindestens ein Sonderzeichen
 * - Keine Begrenzung der Passwortlänge (bewusst kein maxLength)
 */

export interface PasswordRequirement {
  id: string;
  label: string;
  test: (password: string) => boolean;
}

export const PASSWORD_REQUIREMENTS: PasswordRequirement[] = [
  {
    id: 'length',
    label: 'Mindestens 12 Zeichen',
    test: (password) => password.length >= 12,
  },
  {
    id: 'case',
    label: 'Groß- und Kleinschreibung',
    test: (password) => /[a-z]/.test(password) && /[A-Z]/.test(password),
  },
  {
    id: 'number',
    label: 'Mindestens eine Zahl',
    test: (password) => /\d/.test(password),
  },
  {
    id: 'special',
    label: 'Mindestens ein Sonderzeichen',
    test: (password) => /[^a-zA-Z0-9]/.test(password),
  },
];

export interface PasswordRequirementState {
  id: string;
  label: string;
  met: boolean;
}

/**
 * Bewertet ein Passwort gegen alle Anforderungen und gibt den
 * Erfüllungsstatus je Anforderung zurück (für die interaktive Checkliste).
 */
export function evaluatePasswordRequirements(password: string): PasswordRequirementState[] {
  return PASSWORD_REQUIREMENTS.map((requirement) => ({
    id: requirement.id,
    label: requirement.label,
    met: requirement.test(password),
  }));
}

/**
 * Prüft, ob ein Passwort alle Anforderungen erfüllt.
 */
export function isPasswordValid(password: string): boolean {
  return PASSWORD_REQUIREMENTS.every((requirement) => requirement.test(password));
}

/**
 * Liefert eine nutzerfreundliche Fehlermeldung (oder null, wenn gültig),
 * inklusive der noch nicht erfüllten Anforderungen.
 */
export function getPasswordPolicyError(password: string): string | null {
  if (isPasswordValid(password)) {
    return null;
  }
  const unmet = PASSWORD_REQUIREMENTS.filter((requirement) => !requirement.test(password)).map(
    (requirement) => requirement.label
  );
  return `Passwort-Anforderungen nicht erfüllt: ${unmet.join(', ')}`;
}
