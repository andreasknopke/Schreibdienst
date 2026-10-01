"use client";

import { evaluatePasswordRequirements } from '@/lib/passwordPolicy';

interface PasswordRequirementsProps {
  password: string;
}

/**
 * Interaktive Checkliste der Passwort-Anforderungen.
 * Erfüllte Anforderungen werden live abgehakt, sobald der Benutzer tippt.
 */
export default function PasswordRequirements({ password }: PasswordRequirementsProps) {
  const requirements = evaluatePasswordRequirements(password);

  return (
    <div className="space-y-1.5 rounded-xl border border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-800/60">
      <p className="text-xs font-medium text-gray-600 dark:text-gray-300">
        Das Passwort muss folgende Anforderungen erfüllen:
      </p>
      <ul className="space-y-1">
        {requirements.map((requirement) => (
          <li
            key={requirement.id}
            className={`flex items-center gap-2 text-xs transition-colors ${
              requirement.met
                ? 'text-green-700 dark:text-green-400'
                : 'text-gray-500 dark:text-gray-400'
            }`}
          >
            <span
              className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
                requirement.met
                  ? 'border-green-600 bg-green-600 text-white dark:border-green-500 dark:bg-green-500'
                  : 'border-gray-300 dark:border-gray-600'
              }`}
              aria-hidden="true"
            >
              {requirement.met && (
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" className="h-2.5 w-2.5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                </svg>
              )}
            </span>
            {requirement.label}
          </li>
        ))}
      </ul>
    </div>
  );
}
