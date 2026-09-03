/**
 * Tests für domTextOffsets — die DOM-Offset-Invariante (jsdom).
 *
 * @jest-environment jsdom
 */
import { getNodeOffset, findTextPosition, getLogicalNodeLength } from '@/lib/domTextOffsets';

function buildRoot(html: string): HTMLElement {
  const root = document.createElement('div');
  root.contentEditable = 'true';
  root.innerHTML = html;
  return root;
}

describe('getLogicalNodeLength', () => {
  it('zählt Text-Knoten nach Zeichenlänge und <br> als 1', () => {
    const root = buildRoot('ab<br>cd');
    expect(getLogicalNodeLength(root)).toBe(5); // 'ab' + 1 + 'cd'
  });
});

describe('getNodeOffset / findTextPosition (Roundtrip)', () => {
  it('mappt Text-Positionen korrekt (einfacher Text)', () => {
    const root = buildRoot('Hallo Welt');
    const textNode = root.firstChild as Text;

    expect(getNodeOffset(root, textNode, 0)).toBe(0);
    expect(getNodeOffset(root, textNode, 5)).toBe(5);

    const pos = findTextPosition(root, 6);
    expect(pos?.node).toBe(textNode);
    expect(pos?.offset).toBe(6);
  });

  it('zählt <br> als Länge 1 beim Offset', () => {
    // Aufbau: Text "ab", dann <br>, dann Text "cd"
    const root = buildRoot('ab<br>cd');
    // logische Offsets: 0-1 = 'ab', 2 = <br>, 3-4 = 'cd'
    const cdNode = root.childNodes[2] as Text;

    expect(getNodeOffset(root, cdNode, 0)).toBe(3);
    expect(getNodeOffset(root, cdNode, 2)).toBe(5);
  });

  it('findet Position nach <br> zurück', () => {
    const root = buildRoot('ab<br>cd');
    // Logischer Offset 3 liegt direkt NACH dem <br> (davor: 'ab'=2, <br>=1)
    // → DOM-Position ist der Parent (root) mit Child-Offset 2 (zwischen <br> und 'cd')
    const pos = findTextPosition(root, 3);
    expect(pos?.node).toBe(root);
    expect(pos?.offset).toBe(2);
  });

  it('Roundtrip: getNodeOffset(findTextPosition(x)) === x', () => {
    const root = buildRoot('ab<br>cd');
    for (let offset = 0; offset <= 5; offset += 1) {
      const pos = findTextPosition(root, offset);
      expect(pos).not.toBeNull();
      expect(getNodeOffset(root, pos!.node, pos!.offset)).toBe(offset);
    }
  });

  it('findet Position am Ende (Fallback)', () => {
    const root = buildRoot('ab');
    const pos = findTextPosition(root, 2);
    expect(pos?.node).toBe(root.firstChild);
    expect(pos?.offset).toBe(2);
  });

  it('leerer Root ergibt null', () => {
    const root = buildRoot('');
    expect(findTextPosition(root, 0)).toBeNull();
  });
});
