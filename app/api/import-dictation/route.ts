import { NextRequest, NextResponse } from 'next/server';
import { createOfflineDictationWithRequest, findDictationByOrderNumberWithRequest } from '@/lib/offlineDictationDb';
import { describeDuplicateUpload } from '@/lib/duplicateDictations';
import { compressAudioForSpeech, getAudioDuration } from '@/lib/audioCompression';
import { enqueueDictationProcessing } from '@/lib/dictationProcessor';
import { parseSpeaKINGXml } from '@/lib/speaKingXml';

export const runtime = 'nodejs';

/**
 * Import a dictation from SpeaKING .dictation file
 * Expects multipart form data with:
 * - xml: The .dictation XML file
 * - audio: The audio file
 */
export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    
    const xmlFile = formData.get('xml') as File | null;
    const audioFile = formData.get('audio') as File | null;
    
    if (!xmlFile) {
      return NextResponse.json({ error: '.dictation Datei erforderlich' }, { status: 400 });
    }
    
    if (!audioFile) {
      return NextResponse.json({ error: 'Audio-Datei erforderlich' }, { status: 400 });
    }
    
    // Read and parse XML
    const xmlContent = await xmlFile.text();
    console.log(`[Import] Parsing XML file: ${xmlFile.name} (${xmlContent.length} chars)`);
    
    let metadata;
    try {
      metadata = parseSpeaKINGXml(xmlContent);
    } catch (parseError: any) {
      console.error(`[Import] XML parse error: ${parseError.message}`);
      return NextResponse.json({ error: `XML parse error: ${parseError.message}` }, { status: 400 });
    }
    
    console.log(`[Import] Parsed metadata:`, {
      orderNumber: metadata.orderNumber,
      username: metadata.username,
      priority: metadata.priority,
      patientName: metadata.patientName,
      expectedAudio: metadata.audioFilename,
      actualAudio: audioFile.name,
    });

    // Duplikatsschutz: eine Auftragsnummer darf nur einmal existieren –
    // unabhängig davon, ob der vorhandene Eintrag noch aktiv, fertig,
    // fehlgeschlagen oder archiviert ist.
    if (metadata.orderNumber) {
      const existing = await findDictationByOrderNumberWithRequest(request, metadata.orderNumber);
      if (existing) {
        console.warn(`[Import] Duplicate upload rejected for order ${metadata.orderNumber} (existing #${existing.id}, status ${existing.status}, archived ${existing.archived})`);
        return NextResponse.json(
          {
            error: describeDuplicateUpload(existing),
            existingDictationId: existing.id,
            existingStatus: existing.status,
            existingArchived: existing.archived,
          },
          { status: 409 }
        );
      }
    }

    // Read audio file
    const audioBuffer = Buffer.from(await audioFile.arrayBuffer());
    const audioMimeType = audioFile.type || 'audio/wav';
    
    console.log(`[Import] Audio file: ${audioFile.name}, ${(audioBuffer.length / 1024).toFixed(1)} KB, type: ${audioMimeType}`);
    
    // Compress audio for storage
    let finalAudioBuffer = audioBuffer;
    let finalMimeType = audioMimeType;
    
    try {
      const compressed = await compressAudioForSpeech(audioBuffer, audioMimeType);
      if (compressed.compressed) {
        const originalSize = audioBuffer.length;
        const compressedSize = compressed.data.length;
        const reduction = ((1 - compressedSize / originalSize) * 100).toFixed(1);
        console.log(`[Import] Audio compressed: ${(originalSize / 1024).toFixed(1)}KB → ${(compressedSize / 1024).toFixed(1)}KB (${reduction}% reduction)`);
        finalAudioBuffer = Buffer.from(compressed.data);
        finalMimeType = compressed.mimeType;
      }
    } catch (compressError: any) {
      console.warn(`[Import] Audio compression failed, using original: ${compressError.message}`);
    }
    
    // Get actual audio duration using ffprobe
    let actualDuration = 0;
    try {
      actualDuration = await getAudioDuration(finalAudioBuffer, finalMimeType);
      if (actualDuration > 0) {
        console.log(`[Import] Detected audio duration: ${actualDuration.toFixed(2)}s`);
      } else {
        // Fallback to estimate if ffprobe fails
        if (audioMimeType.includes('webm') || audioMimeType.includes('ogg')) {
          actualDuration = Math.round(audioBuffer.length / 12000);
        } else if (audioMimeType.includes('mp3') || audioMimeType.includes('mpeg')) {
          actualDuration = Math.round(audioBuffer.length / 16000);
        } else {
          actualDuration = Math.round(audioBuffer.length / 32000);
        }
        console.log(`[Import] Fallback estimated duration: ${actualDuration}s`);
      }
    } catch (durationError: any) {
      console.warn(`[Import] Error detecting audio duration: ${durationError.message}`);
      // Use estimate as fallback
      actualDuration = Math.round(audioBuffer.length / 32000);
    }
    
    // Create dictation in database
    const dictationId = await createOfflineDictationWithRequest(request, {
      username: metadata.username,
      audioData: finalAudioBuffer,
      audioMimeType: finalMimeType,
      audioDuration: actualDuration,
      orderNumber: metadata.orderNumber,
      patientName: metadata.patientName,
      patientDob: metadata.patientDob,
      priority: metadata.priority,
      mode: 'befund',
      bemerkung: metadata.bemerkung,
      termin: metadata.termin,
      fachabteilung: metadata.fachabteilung,
      berechtigte: metadata.berechtigte,
    });
    
    console.log(`[Import] ✓ Created dictation #${dictationId} for user ${metadata.username}, order ${metadata.orderNumber}, duration: ${actualDuration.toFixed(1)}s`);
    
    // Verarbeitung einreihen (nicht direkt starten): Der Scheduler lässt nur
    // eine begrenzte Anzahl Diktate gleichzeitig laufen, der Rest bleibt auf
    // 'pending' und zeigt in der Warteschlange „wartend“.
    enqueueDictationProcessing(request, dictationId)
      .then(() => console.log(`[Import] ✓ Dictation #${dictationId} processed successfully`))
      .catch(err => console.error(`[Import] ✗ Dictation #${dictationId} processing failed: ${err.message}`));
    
    return NextResponse.json({
      success: true,
      dictationId,
      message: 'Diktat importiert und Verarbeitung gestartet.',
      metadata: {
        orderNumber: metadata.orderNumber,
        username: metadata.username,
        priority: metadata.priority,
        patientName: metadata.patientName,
      },
    });
    
  } catch (error: any) {
    if (error?.code === 'ER_DUP_ENTRY') {
      console.warn('[Import] Duplicate upload rejected (unique index)');
      return NextResponse.json(
        { error: 'Für diese Auftragsnummer existiert bereits ein Diktat. Bitte den bestehenden Eintrag löschen oder die Duplikat-Ansicht verwenden.' },
        { status: 409 }
      );
    }
    console.error(`[Import] Error: ${error.message}`);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
