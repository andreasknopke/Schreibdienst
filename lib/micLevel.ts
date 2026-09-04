/**
 * Berechnet einen Mikrofonpegel (0-100) aus einem AnalyserNode.
 *
 * Wichtig: nutzt den ZEITBEREICH (getByteTimeDomainData), nicht das
 * Frequenzspektrum. Ein Durchschnitt ueber alle Frequenzbins ist ein
 * schlechtes Lautstaerkemass, weil Sprachenergie fast ausschliesslich in
 * den tiefen Frequenzen liegt und die hohen Bins nahe 0 sind – der Wert
 * bleibt dann dauerhaft klein, obwohl laut gesprochen wird.
 *
 * RMS (Root Mean Square) im Zeitbereich entspricht der wahrgenommenen
 * Lautstaerke: Stille ~0, normale Sprache etwa 0.05-0.3, Uebersteuerung
 * naehert sich 1. Die Skalierung (x320) bringt normale Sprache in den
 * gruenen/gelben Bereich und laesst Uebersteuerung rot anschlagen.
 */
export function computeMicLevel(
  analyser: AnalyserNode,
  buffer: Uint8Array
): number {
  analyser.getByteTimeDomainData(buffer);
  let sumSquares = 0;
  for (let i = 0; i < buffer.length; i++) {
    const deviation = (buffer[i] - 128) / 128; // -1..1, 128 = Stille
    sumSquares += deviation * deviation;
  }
  const rms = Math.sqrt(sumSquares / buffer.length);
  return Math.min(100, rms * 320);
}
