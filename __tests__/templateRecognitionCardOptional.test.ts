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
  it('listet einen nicht ausgelösten Satz als nicht angesagt', () => {
    const html = render(recognitionFor('Vorlage CT Thorax'));
    expect(html).toContain('nicht angesagt');
    expect(html).toContain('Optional: ');
    expect(html).toContain('Bei Aufnahme bestand Fieber.');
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

  it('zeigt einen ausgelösten Satz als eingesetzt und ohne Klammern', () => {
    const html = render(recognitionFor('Vorlage CT Thorax fieber'));
    expect(html).toContain('eingesetzt');
    expect(html).not.toContain('{{');
    expect(html).not.toContain('bg-amber-100');
  });

  it('lässt den Optional-Hinweis weg, wenn die Vorlage keine optionalen Sätze hat', () => {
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
    expect(html).not.toContain('Optional: ');
    expect(html).not.toContain('Optionale Sätze');
    // Ohne optionale Sätze bleibt die Vorschau der eingesetzte Text.
    expect(html).toContain('Puls 72/min.');
  });
});
