import Link from 'next/link';

/**
 * Schließen-Kreuz für die eigenständigen Rechtsseiten (`/impressum`,
 * `/datenschutz`).
 *
 * Die Seiten liegen außerhalb des Dashboards und haben daher keinen
 * `CentralViewHeader` (siehe DESIGN_GUIDELINE.md, Abschnitt 11/12.9) – ohne
 * dieses Kreuz kommt man nur über die Seitenleiste zurück. Es führt immer zum
 * Diktat (`/`), genau wie das Kreuz einer zentralen Ansicht.
 *
 * Bewusst ein `Link` (kein `useRouter`): so bleibt die Seite ein
 * Server-Component mit `metadata`-Export.
 */
export default function LegalPageCloseButton({ title }: { title: string }) {
  return (
    <Link
      href="/"
      className="-m-1 shrink-0 rounded-lg p-1 text-gray-500 hover:text-gray-700 focus-visible:ring-2 focus-visible:ring-[rgb(var(--ring))] dark:hover:text-gray-300"
      title="Zurück zum Diktat"
      aria-label={`${title} schließen und zurück zum Diktat`}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M18 6L6 18" />
        <path d="M6 6l12 12" />
      </svg>
    </Link>
  );
}
