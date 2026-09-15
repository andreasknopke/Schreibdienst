import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Impressum – Schreibdienst',
  description: 'Impressum und rechtliche Angaben zum Schreibdienst.',
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold text-gray-900 dark:text-gray-100">{title}</h2>
      <div className="space-y-1 text-sm leading-relaxed text-gray-700 dark:text-gray-300">{children}</div>
    </section>
  );
}

export default function ImpressumPage() {
  return (
    <div className="mx-auto max-w-2xl space-y-8 py-4">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Impressum</h1>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">Angaben gemäß § 5 DDG</p>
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
          <a
            href="mailto:christian.knopke@opnwork.de"
            className="text-blue-600 underline dark:text-blue-400"
          >
            christian.knopke@opnwork.de
          </a>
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
    </div>
  );
}
