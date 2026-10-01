import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalSection as Section, LegalLink } from '@/components/LegalSection';
import LegalPageCloseButton from '@/components/LegalPageCloseButton';

export const metadata: Metadata = {
  title: 'Impressum – Schreibdienst',
  description: 'Impressum und rechtliche Angaben zum Schreibdienst.',
};

export default function ImpressumPage() {
  return (
    <div className="mx-auto max-w-2xl space-y-8 py-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Impressum</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">Angaben gemäß § 5 DDG</p>
        </div>
        <LegalPageCloseButton title="Impressum" />
      </div>

      <Section title="Anbieter">
        <p>Klinikum Südstadt Rostock</p>
        <p>Südring 81</p>
        <p>18059 Rostock</p>
        <p>Telefon: +49 (0)381 4401-0</p>
      </Section>

      <Section title="Technische Umsetzung & Kontakt">
        <p>OWC Open Work Consulting GmbH</p>
        <p>Göthestraße 28</p>
        <p>18209 Bad Doberan</p>
        <p>
          Ansprechpartner: Christian Knopke ·{' '}
          <LegalLink href="mailto:christian.knopke@opnwork.de">christian.knopke@opnwork.de</LegalLink>
        </p>
      </Section>

      <Section title="Verantwortlich für den Inhalt nach § 18 Abs. 2 MStV">
        <p>Christian Knopke</p>
        <p>OWC Open Work Consulting GmbH, Göthestraße 28, 18209 Bad Doberan</p>
      </Section>

      <Section title="Haftungsausschluss">
        <p>
          Die Inhalte dieses Angebots werden mit größtmöglicher Sorgfalt erstellt. Für die
          Richtigkeit, Vollständigkeit und Aktualität der Inhalte wird jedoch keine Gewähr
          übernommen.
        </p>
        <p>
          Trotz sorgfältiger inhaltlicher Kontrolle übernehmen wir keine Haftung für die Inhalte
          externer Links. Für den Inhalt der verlinkten Seiten sind ausschließlich deren Betreiber
          verantwortlich.
        </p>
      </Section>

      <Section title="Weitere Informationen">
        <p>
          <Link href="/datenschutz" className="text-blue-600 underline dark:text-blue-400">
            Datenschutzerklärung
          </Link>
        </p>
      </Section>
    </div>
  );
}
