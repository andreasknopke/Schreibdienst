import { NextRequest, NextResponse } from 'next/server';
import { authenticateUserWithRequest } from '@/lib/usersDb';
import { parseBasicAuth } from '@/lib/apiHelpers';
import { getRuntimeConfigWithRequest, saveRuntimeConfigWithRequest, WHISPER_OFFLINE_MODELS, TRANSCRIPTION_SERVICES, parseServiceId, buildServiceId, type RuntimeConfig } from '@/lib/configDb';

// Authenticate root user only
async function getAuthenticatedRoot(request: NextRequest): Promise<boolean> {
  const authHeader = request.headers.get('Authorization');
  if (!authHeader || !authHeader.startsWith('Basic ')) {
    return false;
  }
  
  try {
    const parsed = parseBasicAuth(authHeader);
    if (!parsed) return false;
    
    // Only root user can change system config
    if (parsed.username.toLowerCase() !== 'root') {
      return false;
    }
    
    const result = await authenticateUserWithRequest(request, parsed.username, parsed.password);
    return result.success;
  } catch {
    // Invalid auth header
  }
  
  return false;
}

// GET /api/config - Get current config (any authenticated user)
export async function GET(request: NextRequest) {
  const config = await getRuntimeConfigWithRequest(request);
  
  // Return config with environment info
  const envInfo = {
    hasOpenAIKey: !!process.env.OPENAI_API_KEY,
    hasElevenLabsKey: !!process.env.ELEVENLABS_API_KEY,
    hasWhisperUrl: !!process.env.WHISPER_SERVICE_URL,
    hasLMStudioUrl: !!process.env.LLM_STUDIO_URL,
    hasMistralKey: !!process.env.MISTRAL_API_KEY,
    hasFastWhisperUrl: !!process.env.FAST_WHISPER_WS_URL,
    hasVoxtralLocalUrl: !!process.env.VOXTRAL_LOCAL_URL,
    whisperServiceUrl: process.env.WHISPER_SERVICE_URL || 'http://localhost:5000',
    lmStudioUrl: process.env.LLM_STUDIO_URL || 'http://localhost:1234',
    fastWhisperWsUrl: process.env.FAST_WHISPER_WS_URL || 'ws://localhost:5001',
    voxtralLocalUrl: process.env.VOXTRAL_LOCAL_URL || 'http://localhost:8000',
    openaiModel: process.env.OPENAI_MODEL || '',
    mistralModel: process.env.MISTRAL_MODEL || '',
  };
  
  return NextResponse.json({ 
    config,
    envInfo,
    availableTranscriptionProviders: getAvailableTranscriptionProviders(envInfo),
    availableTranscriptionServices: getAvailableTranscriptionServices(envInfo),
    availableLLMProviders: getAvailableLLMProviders(envInfo),
  });
}

function getAvailableTranscriptionProviders(envInfo: any): { id: string; name: string; available: boolean; reason?: string }[] {
  return [
    {
      id: 'whisperx',
      name: 'WhisperX (Lokal/Remote)',
      available: envInfo.hasWhisperUrl,
      reason: envInfo.hasWhisperUrl ? undefined : 'WHISPER_SERVICE_URL nicht konfiguriert',
    },
    {
      id: 'fast_whisper',
      name: 'Fast Whisper (WebSocket)',
      available: envInfo.hasFastWhisperUrl,
      reason: envInfo.hasFastWhisperUrl ? undefined : 'FAST_WHISPER_WS_URL nicht konfiguriert',
    },
    {
      id: 'elevenlabs',
      name: 'ElevenLabs (Cloud)',
      available: envInfo.hasElevenLabsKey,
      reason: envInfo.hasElevenLabsKey ? undefined : 'ELEVENLABS_API_KEY nicht konfiguriert',
    },
    {
      id: 'mistral',
      name: 'Mistral Voxtral Mini (Cloud)',
      available: envInfo.hasMistralKey,
      reason: envInfo.hasMistralKey ? undefined : 'MISTRAL_API_KEY nicht konfiguriert',
    },
    {
      id: 'voxtral_local',
      name: 'Voxtral Lokal (vLLM/GPU)',
      available: envInfo.hasVoxtralLocalUrl,
      reason: envInfo.hasVoxtralLocalUrl ? undefined : 'VOXTRAL_LOCAL_URL nicht konfiguriert',
    },
  ];
}

function getAvailableTranscriptionServices(envInfo: any): { id: string; name: string; available: boolean; reason?: string; isCloud: boolean }[] {
  return TRANSCRIPTION_SERVICES.map(svc => {
    let available = false;
    let reason: string | undefined;

    switch (svc.provider) {
      case 'whisperx':
        available = envInfo.hasWhisperUrl;
        reason = available ? undefined : 'WHISPER_SERVICE_URL nicht konfiguriert';
        break;
      case 'fast_whisper':
        available = envInfo.hasFastWhisperUrl;
        reason = available ? undefined : 'FAST_WHISPER_WS_URL nicht konfiguriert';
        break;
      case 'elevenlabs':
        available = envInfo.hasElevenLabsKey;
        reason = available ? undefined : 'ELEVENLABS_API_KEY nicht konfiguriert';
        break;
      case 'mistral':
        available = envInfo.hasMistralKey;
        reason = available ? undefined : 'MISTRAL_API_KEY nicht konfiguriert';
        break;
      case 'voxtral_local':
        available = envInfo.hasVoxtralLocalUrl;
        reason = available ? undefined : 'VOXTRAL_LOCAL_URL nicht konfiguriert';
        break;
    }

    return { id: svc.id, name: svc.name, available, reason, isCloud: svc.isCloud };
  });
}

function getAvailableLLMProviders(envInfo: any): { id: string; name: string; available: boolean; reason?: string }[] {
  return [
    {
      id: 'openai',
      name: 'OpenAI (GPT-4o)',
      available: envInfo.hasOpenAIKey,
      reason: envInfo.hasOpenAIKey ? undefined : 'OPENAI_API_KEY nicht konfiguriert',
    },
    {
      id: 'lmstudio',
      name: 'LM Studio (Lokal)',
      available: envInfo.hasLMStudioUrl,
      reason: envInfo.hasLMStudioUrl ? undefined : 'LLM_STUDIO_URL nicht konfiguriert',
    },
    {
      id: 'mistral',
      name: 'Mistral AI',
      available: envInfo.hasMistralKey,
      reason: envInfo.hasMistralKey ? undefined : 'MISTRAL_API_KEY nicht konfiguriert',
    },
  ];
}

// POST /api/config - Update config (root only)
export async function POST(request: NextRequest) {
  const isRoot = await getAuthenticatedRoot(request);
  
  if (!isRoot) {
    return NextResponse.json({ success: false, error: 'Nur der root-Benutzer kann die System-Konfiguration ändern' }, { status: 403 });
  }

  try {
    const body = await request.json();
    const currentConfig = await getRuntimeConfigWithRequest(request);
    
    // Validate and merge
    const newConfig: RuntimeConfig = {
      ...currentConfig,
    };
    
    if (body.transcriptionProvider && ['whisperx', 'elevenlabs', 'mistral', 'fast_whisper', 'voxtral_local'].includes(body.transcriptionProvider)) {
      newConfig.transcriptionProvider = body.transcriptionProvider;
    }
    
    if (body.llmProvider && ['openai', 'lmstudio', 'mistral'].includes(body.llmProvider)) {
      newConfig.llmProvider = body.llmProvider;
    }
    
    // Validate whisperModel - accepts both short IDs and full HuggingFace paths
    const validWhisperModels = [
      'large-v3',
      'guillaumekln/faster-whisper-large-v2',
      'large-v2',
      'primeline-whisper-large-v3-turbo-german',
      'primeline/whisper-large-v3-turbo-german',
      'primeline-turbo-de-int8_bf16',
      'cstr/whisper-large-v3-turbo-german-int8_float32',
    ];
    if (body.whisperModel && validWhisperModels.includes(body.whisperModel)) {
      newConfig.whisperModel = body.whisperModel === 'primeline/whisper-large-v3-turbo-german'
        || body.whisperModel === 'primeline-turbo-de-int8_bf16'
        || body.whisperModel === 'cstr/whisper-large-v3-turbo-german-int8_float32'
        ? 'primeline-whisper-large-v3-turbo-german'
        : body.whisperModel;
    }
    
    if (body.openaiModel) {
      newConfig.openaiModel = body.openaiModel;
    }
    
    if (body.mistralModel) {
      newConfig.mistralModel = body.mistralModel;
    }
    
    // Validate whisperOfflineModel
    if (body.whisperOfflineModel) {
      const validOfflineModels = WHISPER_OFFLINE_MODELS.map(m => m.id);
      if (validOfflineModels.includes(body.whisperOfflineModel)) {
        newConfig.whisperOfflineModel = body.whisperOfflineModel;
      }
    }
    
    if (typeof body.llmPromptAddition === 'string') {
      newConfig.llmPromptAddition = body.llmPromptAddition;
    }
    
    // Double Precision Pipeline settings
    if (typeof body.doublePrecisionEnabled === 'boolean') {
      newConfig.doublePrecisionEnabled = body.doublePrecisionEnabled;
    }
    
    if (body.doublePrecisionSecondProvider && ['whisperx', 'elevenlabs', 'mistral'].includes(body.doublePrecisionSecondProvider)) {
      newConfig.doublePrecisionSecondProvider = body.doublePrecisionSecondProvider;
    }
    
    if (body.doublePrecisionWhisperModel && typeof body.doublePrecisionWhisperModel === 'string') {
      newConfig.doublePrecisionWhisperModel = body.doublePrecisionWhisperModel;
    }
    
    if (body.doublePrecisionMode && ['parallel', 'sequential'].includes(body.doublePrecisionMode)) {
      newConfig.doublePrecisionMode = body.doublePrecisionMode;
    }
    
    // LM-Studio Session Override settings
    if (typeof body.lmStudioModelOverride === 'string') {
      newConfig.lmStudioModelOverride = body.lmStudioModelOverride;
    }
    
    if (typeof body.lmStudioUseApiMode === 'boolean') {
      newConfig.lmStudioUseApiMode = body.lmStudioUseApiMode;
    }
    
    // Auto-Generate LLM settings
    if (body.autoGenerateLlmProvider && ['openai', 'lmstudio', 'mistral'].includes(body.autoGenerateLlmProvider)) {
      newConfig.autoGenerateLlmProvider = body.autoGenerateLlmProvider;
    }
    
    if (typeof body.autoGenerateOpenaiModel === 'string') {
      newConfig.autoGenerateOpenaiModel = body.autoGenerateOpenaiModel;
    }
    
    if (typeof body.autoGenerateMistralModel === 'string') {
      newConfig.autoGenerateMistralModel = body.autoGenerateMistralModel;
    }

    // Custom-Action LLM settings (Aktions-Buttons und „Frag die lokale KI…“)
    if (body.customActionLlmProvider && ['openai', 'lmstudio', 'mistral'].includes(body.customActionLlmProvider)) {
      newConfig.customActionLlmProvider = body.customActionLlmProvider;
    }

    if (typeof body.customActionOpenaiModel === 'string') {
      newConfig.customActionOpenaiModel = body.customActionOpenaiModel;
    }

    if (typeof body.customActionMistralModel === 'string') {
      newConfig.customActionMistralModel = body.customActionMistralModel;
    }

    if (body.voxtralLocalOnlineMode && ['websocket', 'chunk'].includes(body.voxtralLocalOnlineMode)) {
      newConfig.voxtralLocalOnlineMode = body.voxtralLocalOnlineMode;
    }
    
    if (typeof body.voxtralLocalUseFinetune === 'boolean') {
      newConfig.voxtralLocalUseFinetune = body.voxtralLocalUseFinetune;
    }
    
    // ---- Unified Service Selections ----
    const validServiceIds = TRANSCRIPTION_SERVICES.map(s => s.id);
    
    if (body.onlineService && typeof body.onlineService === 'string') {
      if (validServiceIds.includes(body.onlineService)) {
        newConfig.onlineService = body.onlineService;
        // Keep legacy fields in sync for backwards compatibility
        const parsed = parseServiceId(body.onlineService);
        newConfig.transcriptionProvider = parsed.provider;
        if (parsed.whisperModel) {
          newConfig.whisperModel = parsed.whisperModel;
        }
      }
    }
    
    if (body.offlineService && typeof body.offlineService === 'string') {
      if (validServiceIds.includes(body.offlineService)) {
        newConfig.offlineService = body.offlineService;
        // Keep legacy offline model in sync
        const parsed = parseServiceId(body.offlineService);
        if (parsed.whisperModel) {
          newConfig.whisperOfflineModel = parsed.whisperModel as any;
        }
      }
    }
    
    if (body.doublePrecisionService && typeof body.doublePrecisionService === 'string') {
      if (validServiceIds.includes(body.doublePrecisionService)) {
        newConfig.doublePrecisionService = body.doublePrecisionService;
        // Keep legacy fields in sync
        const parsed = parseServiceId(body.doublePrecisionService);
        newConfig.doublePrecisionSecondProvider = parsed.provider as any;
        if (parsed.whisperModel) {
          newConfig.doublePrecisionWhisperModel = parsed.whisperModel;
        }
      }
    }
    
    await saveRuntimeConfigWithRequest(request, newConfig);
    
    return NextResponse.json({ success: true, config: newConfig });
  } catch (error) {
    console.error('Config update error:', error);
    return NextResponse.json({ success: false, error: 'Konfiguration konnte nicht gespeichert werden' }, { status: 500 });
  }
}
