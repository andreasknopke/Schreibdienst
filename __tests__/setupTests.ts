// Gemeinsames Setup für Jest-Tests, die im jsdom-Kontext laufen.
// ReactDOMServer benötigt TextEncoder/TextDecoder, die in älteren Node-
// Versionen nicht global im jsdom verfügbar sind.
import { TextEncoder, TextDecoder } from 'util';

if (typeof global.TextEncoder === 'undefined') {
  global.TextEncoder = TextEncoder as typeof global.TextEncoder;
}
if (typeof global.TextDecoder === 'undefined') {
  global.TextDecoder = TextDecoder as typeof global.TextDecoder;
}
