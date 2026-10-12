/**
 * Regressionstest für die Vorschau der optionalen Sätze (`{{ … }}`) in der
 * Baustein-Karte, die direkt nach einem Vorlagen-Sprachbefehl erscheint.
 *
 * Ohne Auslösewort verschwindet ein optionaler Satz beim Einsetzen restlos –
 * dann muss die Karte ihn trotzdem zeigen, sonst erfährt der Arzt nie, dass es
 * ihn gibt (und mit welchem Stichwort er ihn auslöst).
 *
 * @jest-environment jsdom
 */
import React from 'react';
import ReactDOMServer from 'react-dom/server';
import TemplateRecognitionCard, {
  type TemplateRecognition,
} from '@/components/TemplateRecognitionCard';
import { parseTemplateVoiceCommand, type VoiceTemplate } from '@/lib/templateVoiceCommand';

function render(recognition: TemplateRecognition): string {
  return ReactDOMServer.renderToString(
    React.createElement(TemplateRecognitionCard, { recognition, onClose: () => {} }),
  );
}

const thorax: VoiceTemplate = {
  id: 30,
  name: 'CT Thorax',
  content: 'CT Thorax.{{ Bei Aufnahme bestand Fieber. }} Kein Erguss.',
};

/** Karte aus demselben Weg bauen wie der Sprachbefehl in `app/page.tsx`. */
function recognitionFor(utterance: string): TemplateRecognition {
  const command = parseTemplateVoiceCommand(utterance, [thorax])!;
  return {
    name: command.templateName,
    fields: command.fields,
    optionGroups: command.optionGroups,
    optionalBlocks: command.optionalBlocks,
    unused: command.unused,
    needsIntegration: command.needsIntegration,
    content: command.filledContent,
    previewContent: command.previewContent,
    fillMode: false,
  };
}

describe('TemplateRecognitionCard: optionale Sätze', () => {
  it('listet einen nicht ausgelösten Satz ohne erklärenden Text', () => {
    const html = render(recognitionFor('Vorlage CT Thorax'));
    expect(html).toContain('Bei Aufnahme bestand Fieber.');
    // Der Status wird nur über Farbe/Symbol signalisiert, nicht über Text.
    expect(html).not.toContain('Optional: ');
    expect(html).not.toContain('nicht angesagt');
    expect(html).not.toContain('Optionale Sätze in');
    // Die Auslösewörter stehen nur im Tooltip (title), nicht sichtbar.
    expect(html).toContain('title="Optionaler Satz – Auslöser: aufnahme, bestand, fieber"');
  });

  it('hebt einen nicht ausgelösten Satz amber hervor', () => {
    const html = render(recognitionFor('Vorlage CT Thorax'));
    expect(html).toContain('text-amber-800 dark:text-amber-200');
  });

  it('zeigt den nicht ausgelösten Satz im Vorschautext als {{ … }} (amber)', () => {
    const html = render(recognitionFor('Vorlage CT Thorax'));
    // In der Textvorschau steht der Satz weiterhin mit {{ }} …
    const preview = html.slice(html.indexOf('<pre'));
    expect(preview).toContain('{{');
    expect(preview).toContain('Kein Erguss.');
    // … und ist farblich als optional markiert.
    expect(preview).toContain('bg-amber-100');
  });

  it('zeigt einen ausgelösten Satz wie normalen Text (nicht amber) und ohne Klammern', () => {
    const html = render(recognitionFor('Vorlage CT Thorax fieber'));
    expect(html).toContain('Bei Aufnahme bestand Fieber.');
    // Eingesetzt = normale Textfarbe; kein Amber-Marker, keine Klammern.
    expect(html).not.toContain('{{');
    expect(html).not.toContain('bg-amber-100');
    expect(html).not.toContain('text-amber-800 dark:text-amber-200');
  });

  it('lässt den optionalen Eintrag weg, wenn die Vorlage keine optionalen Sätze hat', () => {
    const puls: VoiceTemplate = { id: 2, name: 'Puls', content: 'Puls [puls=72]/min.' };
    const command = parseTemplateVoiceCommand('Vorlage Puls', [puls])!;
    const html = render({
      name: command.templateName,
      fields: command.fields,
      optionGroups: command.optionGroups,
      optionalBlocks: command.optionalBlocks,
      unused: command.unused,
      needsIntegration: command.needsIntegration,
      content: command.filledContent,
      previewContent: command.previewContent,
      fillMode: false,
    });
    expect(html).not.toContain('Optional');
    expect(html).not.toContain('text-amber-800 dark:text-amber-200');
    // Ohne optionale Sätze bleibt die Vorschau der eingesetzte Text.
    expect(html).toContain('Puls 72/min.');
  });
});
