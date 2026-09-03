/**
 * domTextOffsets — DOM-Offset-Invariante als eigenes Modul.
 *
 * Invariante: Ein `contenteditable`-Editor wird über einen logischen
 * Textoffset adressiert, in dem Text-Knoten nach ihrer Zeichenlänge und
 * `<br>`-Umbrüche als Länge 1 zählen. Diese Invariante lebte bisher
 * gleichzeitig in `RichTextDictationEditor` (Lexical) und — als
 * Kommentar-Wissen — in `lib/richTextFormatting.ts`; jetzt ist sie an
 * einem Ort. Beide Consumer kreuzen denselben Seam: logische Position
 * ↔ DOM-(Node, offset).
 *
 * Reine DOM-Funktionen ohne React/Lexical-Importe — in jsdom testbar.
 */

/** Logische Länge eines DOM-Knotens: Textlänge, `<br>` = 1, sonst Summe der Kinder. */
export function getLogicalNodeLength(node: Node): number {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent?.length ?? 0;
  }

  if (node instanceof HTMLBRElement) {
    return 1;
  }

  let total = 0;
  node.childNodes.forEach((childNode) => {
    total += getLogicalNodeLength(childNode);
  });
  return total;
}

function isLineBreakDomNode(node: Node): node is HTMLBRElement {
  return node instanceof HTMLBRElement;
}

/** Logischer Offset von `targetNode` innerhalb `root`, ausschließlich eigener Kind-Offsets. */
function getOffsetBeforeNode(root: HTMLElement, targetNode: Node): number {
  let offset = 0;
  let currentNode: Node | null = targetNode;

  while (currentNode && currentNode !== root) {
    let sibling = currentNode.previousSibling;
    while (sibling) {
      offset += getLogicalNodeLength(sibling);
      sibling = sibling.previousSibling;
    }
    currentNode = currentNode.parentNode;
  }

  return offset;
}

/** Logischer Offset der ersten `targetOffset` Kinder eines Elements. */
function getOffsetWithinElement(targetNode: Node, targetOffset: number): number {
  let offset = 0;
  const childNodes = Array.from(targetNode.childNodes);

  for (let index = 0; index < Math.min(targetOffset, childNodes.length); index += 1) {
    offset += getLogicalNodeLength(childNodes[index]);
  }

  return offset;
}

/**
 * Übersetzt eine DOM-Range-Position (node, offset) in einen logischen
 * Textoffset innerhalb `root`.
 */
export function getNodeOffset(root: HTMLElement, targetNode: Node, targetOffset: number): number {
  if (targetNode === root) {
    return getOffsetWithinElement(root, targetOffset);
  }

  const baseOffset = getOffsetBeforeNode(root, targetNode);

  if (targetNode.nodeType === Node.TEXT_NODE) {
    const textLength = targetNode.textContent?.length ?? 0;
    return baseOffset + Math.min(targetOffset, textLength);
  }

  return baseOffset + getOffsetWithinElement(targetNode, targetOffset);
}

/**
 * Umkehrung von `getNodeOffset`: findet die DOM-Position (node, offset)
 * zu einem logischen Textoffset. Behandelt speziell:
 * - Offset exakt am Ende eines Text-Knotens
 * - Cursor vor/auf/nach einem `<br>`
 * - Fallback auf das letzte Kind, wenn kein Treffer
 */
export function findTextPosition(root: HTMLElement, targetOffset: number): { node: Node; offset: number } | null {
  function visit(node: Node, traversed: number): { node: Node; offset: number; traversed: number } | null {
    if (node.nodeType === Node.TEXT_NODE) {
      const textLength = node.textContent?.length ?? 0;
      // targetOffset liegt in diesem Text-Node
      if (targetOffset < traversed + textLength) {
        return {
          node,
          offset: Math.max(0, targetOffset - traversed),
          traversed,
        };
      }
      // targetOffset liegt EXAKT am Ende dieses Text-Nodes
      if (targetOffset === traversed + textLength) {
        return {
          node,
          offset: textLength,
          traversed,
        };
      }
      // targetOffset liegt dahinter → weitersuchen (kein return null!)
      // Fall-through zum Geschwister-Loop
    }

    if (isLineBreakDomNode(node)) {
      if (targetOffset <= traversed) {
        // Cursor vor oder auf diesem <br> → Position davor
        const parentNode = node.parentNode;
        if (!parentNode) {
          return null;
        }
        const siblingIndex = Array.from(parentNode.childNodes).indexOf(node);
        return { node: parentNode, offset: siblingIndex, traversed };
      }
      if (targetOffset === traversed + 1) {
        // Cursor genau nach diesem <br>
        const parentNode = node.parentNode;
        if (!parentNode) {
          return null;
        }
        const siblingIndex = Array.from(parentNode.childNodes).indexOf(node);
        return { node: parentNode, offset: siblingIndex + 1, traversed };
      }
      // targetOffset liegt weiter dahinter → weitersuchen
    }

    // Für Nicht-Blatt-Knoten: Kinder durchgehen
    let childTraversed = traversed;
    for (const childNode of Array.from(node.childNodes)) {
      const childLength = getLogicalNodeLength(childNode);
      // Nur in Kind eintauchen, wenn targetOffset in dessen Bereich liegt
      if (targetOffset <= childTraversed + childLength) {
        const result = visit(childNode, childTraversed);
        if (result) {
          return result;
        }
        // Kein Treffer → nächsten Geschwister versuchen
      }
      childTraversed += childLength;
    }

    // Nichts gefunden in diesem Unterbaum
    return null;
  }

  const result = visit(root, 0);
  if (result) {
    return { node: result.node, offset: result.offset };
  }

  // Fallback: ans Ende des letzten Kindes
  if (root.lastChild) {
    const lastNode = root.lastChild;
    if (isLineBreakDomNode(lastNode) && lastNode.parentNode) {
      const siblingIndex = Array.from(lastNode.parentNode.childNodes).indexOf(lastNode);
      return { node: lastNode.parentNode, offset: siblingIndex + 1 };
    }
    const textLength = lastNode.textContent?.length ?? 0;
    return { node: lastNode, offset: textLength };
  }

  return null;
}
