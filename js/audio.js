export function mapMediaError(err, context = 'microfone') {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return `Permissão negada para acessar ${context}. Libere nas configurações do navegador e tente novamente.`;
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return `Nenhum dispositivo de ${context} foi encontrado.`;
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return `O dispositivo de ${context} está em uso por outro aplicativo.`;
  }
  if (name === 'OverconstrainedError') {
    return `O dispositivo selecionado não suporta os parâmetros solicitados.`;
  }
  return `Erro ao acessar ${context}: ${err?.message || 'falha desconhecida'}.`;
}

export async function listAudioInputs() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === 'audioinput');
}

export async function acquireMicStream(deviceId) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('Navegador sem suporte a getUserMedia.');
  }

  const audioConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
  if (deviceId) {
    audioConstraints.deviceId = { exact: deviceId };
  }

  return navigator.mediaDevices.getUserMedia({
    audio: audioConstraints,
    video: false,
  });
}

/**
 * Monitors voice activity using Web Audio API AnalyserNode without routing
 * to AudioContext.destination (prevents duplicate/echo playback).
 */
export class VoiceActivityMonitor {
  constructor(onActivity) {
    this.onActivity = onActivity;
    this.ctx = null;
    this.entries = new Map();
    this.timerId = null;
    this.speakingThreshold = 0.022;
  }

  ensureContext() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  attach(id, stream) {
    this.remove(id);
    if (!stream || stream.getAudioTracks().length === 0) return;

    const ctx = this.ensureContext();
    if (!ctx) return;

    try {
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.45;
      source.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);
      this.entries.set(id, { source, analyser, data, wasSpeaking: false });
      this.startLoop();
    } catch {
      // Ignore streams that cannot be analysed
    }
  }

  remove(id) {
    const entry = this.entries.get(id);
    if (!entry) return;
    try {
      entry.source.disconnect();
      entry.analyser.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    this.entries.delete(id);
    this.onActivity?.(id, false, 0);
  }

  startLoop() {
    if (this.timerId !== null) return;
    this.timerId = window.setInterval(() => {
      if (this.entries.size === 0) return;
      for (const [id, entry] of this.entries.entries()) {
        entry.analyser.getByteTimeDomainData(entry.data);
        let sum = 0;
        for (let i = 0; i < entry.data.length; i += 1) {
          const normalized = (entry.data[i] - 128) / 128;
          sum += normalized * normalized;
        }
        const rms = Math.sqrt(sum / entry.data.length);
        const level = Math.min(1, rms * 4.5);
        const isSpeaking = rms >= this.speakingThreshold;

        if (isSpeaking !== entry.wasSpeaking || level > 0.02) {
          entry.wasSpeaking = isSpeaking;
          this.onActivity?.(id, isSpeaking, level);
        }
      }
    }, 80);
  }

  destroy() {
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
    for (const id of Array.from(this.entries.keys())) {
      this.remove(id);
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
