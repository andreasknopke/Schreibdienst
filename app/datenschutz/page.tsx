import type { Metadata } from 'next';
import Link from 'next/link';
import { LegalSection as Section } from '@/components/LegalSection';
import LegalPageCloseButton from '@/components/LegalPageCloseButton';

export const metadata: Metadata = {
  title: 'Datenschutzerklärung – Schreibdienst',
  description: 'Informationen zur Verarbeitung personenbezogener Daten im Schreibdienst.',
};

// Hinweis: Die Inhalte dieser Seite sind Platzhalter und müssen vor dem produktiven
// Einsatz durch die verantwortliche Stelle (ggf. mit Datenschutzbeauftragten/Rechtsberatung)
// geprüft und vervollständigt werden.
const STAND = '[Platzhalter: Monat/Jahr]';

export default function DatenschutzPage() {
  return (
    <div className="mx-auto max-w-2xl space-y-8 py-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Datenschutzerklärung</h1>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Informationen zur Verarbeitung personenbezogener Daten
          </p>
        </div>
        <LegalPageCloseButton title="Datenschutzerklärung" />
      </div>

      <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
        <p className="font-semibold">Entwurf – noch nicht freigegeben</p>
        <p className="mt-1">
          Diese Seite enthält Platzhalter. Alle mit „[Platzhalter: …]“ markierten Angaben müssen
          vor der Veröffentlichung geprüft und ergänzt werden.
        </p>
      </div>

      <Section title="Verantwortlicher">
        <p>Klinikum Südstadt Rostock</p>
        <p>Südring 81</p>
        <p>18059 Rostock</p>
        <p>Telefon: +49 (0)381 4401-0</p>
        <p>[Platzhalter: E-Mail-Adresse des Verantwortlichen]</p>
      </Section>

      <Section title="Datenschutzbeauftragter">
        <p>[Platzhalter: Name und Kontaktdaten des Datenschutzbeauftragten]</p>
      </Section>

      <Section title="Zweck der Verarbeitung">
        <p>
          Der Schreibdienst dient der Umwandlung von gesprochenen Diktaten in Text sowie der
          Unterstützung bei der sprachlichen Nachbearbeitung und Strukturierung von Dokumenten.
        </p>
        <p>[Platzhalter: Konkrete Zwecke und ggf. Rechtsgrundlagen nach Art. 6 DSGVO ergänzen.]</p>
      </Section>

      <Section title="Verarbeitete Daten">
        <p>Im Schreibdienst werden insbesondere folgende Daten verarbeitet:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Zugangsdaten und Benutzerkonto (Benutzername, Passwort-Hash, Rolle, Abteilung)</li>
          <li>Audioaufnahmen der Diktate sowie daraus erzeugte Transkripte</li>
          <li>Wörterbuch-Einträge und Textbausteine</li>
          <li>Nutzungszahlen für die Systemstatistik (keine Audio- oder Textinhalte)</li>
        </ul>
        <p>
          Bei den diktierten Inhalten kann es sich um Gesundheitsdaten im Sinne von Art. 9 DSGVO
          handeln (z. B. Befunde, Diagnosen, Behandlungsangaben).
        </p>
        <p>[Platzhalter: Vollständige Datenkategorien durch den Verantwortlichen ergänzen.]</p>
      </Section>

      <Section title="Verarbeitung und Speicherung">
        <p>
          Die Audioverarbeitung und Transkription erfolgen auf dem eigenen Server. Eine Übermittlung
          von Diktatinhalten an Dritte findet nicht statt, sofern nicht ausdrücklich eine externe
          Verarbeitung (z. B. ein Cloud-Dienst) konfiguriert und aktiviert wurde.
        </p>
        <p>[Platzhalter: Angaben zum eingesetzten Rechenzentrum/Serverstandort ergänzen.]</p>
        <p>[Platzhalter: Angaben zu optionalen externen Diensten ergänzen, falls diese aktiviert sind.]</p>
      </Section>

      <Section title="Empfänger und Auftragsverarbeiter">
        <p>[Platzhalter: Liste der Auftragsverarbeiter inkl. Verträge nach Art. 28 DSGVO.]</p>
      </Section>

      <Section title="Speicherdauer">
        <p>[Platzhalter: Löschfristen für Diktate, Transkripte, Benutzerkonten und Nutzungszahlen.]</p>
      </Section>

      <Section title="Ihre Rechte">
        <p>Sie haben gegenüber dem Verantwortlichen insbesondere folgende Rechte:</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Recht auf Auskunft (Art. 15 DSGVO)</li>
          <li>Recht auf Berichtigung (Art. 16 DSGVO)</li>
          <li>Recht auf Löschung (Art. 17 DSGVO)</li>
          <li>Recht auf Einschränkung der Verarbeitung (Art. 18 DSGVO)</li>
          <li>Recht auf Datenübertragbarkeit (Art. 20 DSGVO)</li>
          <li>Widerspruchsrecht gegen die Verarbeitung (Art. 21 DSGVO)</li>
        </ul>
        <p>[Platzhalter: Verfahren zur Geltendmachung der Rechte beschreiben.]</p>
      </Section>

      <Section title="Beschwerderecht bei der Aufsichtsbehörde">
        <p>
          Sie haben das Recht, sich bei einer Datenschutz-Aufsichtsbehörde über die Verarbeitung
          Ihrer personenbezogenen Daten zu beschweren.
        </p>
        <p>[Platzhalter: Zuständige Aufsichtsbehörde des Verantwortlichen benennen.]</p>
      </Section>

      <Section title="Stand und Änderungen">
        <p>Stand dieser Datenschutzerklärung: {STAND}.</p>
        <p>
          [Platzhalter: Hinweis darauf, dass die Erklärung bei Änderungen der Verarbeitung
          angepasst wird.]
        </p>
      </Section>

      <Section title="Weitere Informationen">
        <p>
          <Link href="/impressum" className="text-blue-600 underline dark:text-blue-400">
            Impressum
          </Link>
        </p>
      </Section>
    </div>
  );
}
