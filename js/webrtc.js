import { APP_ID, FIXED_RELAYS, RESOLUTION_PRESETS, TRYSTERO_VERSION, buildIceServers } from './config.js';

function mapDisplayError(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Permissão negada para compartilhar a tela.';
  }
  if (name === 'NotFoundError') {
    return 'Nenhuma tela ou janela disponível para compartilhamento.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Não foi possível capturar a tela selecionada.';
  }
  return `Erro ao compartilhar tela: ${err?.message || 'falha desconhecida'}.`;
}

export class P2PClient {
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.room = null;
    this.roomId = null;
    this.selfId = null;
    this.nickname = 'Shinobi';

    this.screenStream = null;
    this.screenOptions = {
      resolution: '1080p',
      fps: 60,
      bitrate: 6000000,
    };

    this.profileAction = null;
    this.screenStateAction = null;
    this.requestScreenAction = null;

    this.peerStates = new Map();
    this.seenStreams = new Map();
    this.sentScreenToPeers = new Set();
    this.retryTimers = new Map();
    this.iceMonitorTimer = null;
    this.iceCheckingSince = new Map();
    this.iceFailureNotified = false;
  }

  async join(roomId, nickname, settings) {
    await this.leave();

    this.roomId = roomId;
    this.nickname = nickname;
    this.iceFailureNotified = false;

    const strategy = settings?.strategy || 'mqtt';
    const moduleUrl = `https://esm.sh/@trystero-p2p/${strategy}@${TRYSTERO_VERSION}`;
    const trystero = await import(moduleUrl);

    this.selfId = trystero.selfId;
    const iceServers = buildIceServers(settings);
    const fixedUrls = FIXED_RELAYS[strategy];

    this.room = trystero.joinRoom(
      {
        appId: APP_ID,
        rtcConfig: { iceServers },
        ...(fixedUrls ? { relayConfig: { urls: fixedUrls, redundancy: fixedUrls.length } } : {}),
      },
      roomId
    );

    this.profileAction = this.room.makeAction('profile');
    this.screenStateAction = this.room.makeAction('screenState');
    this.requestScreenAction = this.room.makeAction('reqScreen');

    this.bindRoomEvents();

    this.startIceMonitor();
    return this.selfId;
  }

  bindRoomEvents() {
    if (!this.room) return;

    this.room.onPeerJoin = (peerId) => {
      this.peerStates.set(peerId, {
        nickname: `Peer-${peerId.slice(0, 4)}`,
        sharing: false,
        iceStatus: 'connecting',
      });
      this.iceCheckingSince.set(peerId, Date.now());

      this.profileAction?.send({ nickname: this.nickname, ready: true }, { target: peerId });
      this.screenStateAction?.send({ sharing: Boolean(this.screenStream) }, { target: peerId });

      const pc = this.room.getPeers()[peerId];
      if (pc) {
        pc.addEventListener('track', (e) => {
          const stream = e.streams?.[0] || new MediaStream([e.track]);
          this.handleRemoteStream(peerId, stream);
        });
        pc.getReceivers().forEach((receiver) => {
          if (receiver.track && receiver.track.readyState === 'live') {
            this.handleRemoteStream(peerId, new MediaStream([receiver.track]));
          }
        });
      }

      this.callbacks.onPeerJoin?.(peerId, this.peerStates.get(peerId));
    };

    this.room.onPeerLeave = (peerId) => {
      this.clearRetryTimer(peerId);
      this.peerStates.delete(peerId);
      this.seenStreams.delete(peerId);
      this.sentScreenToPeers.delete(peerId);
      this.iceCheckingSince.delete(peerId);
      this.callbacks.onPeerLeave?.(peerId);
    };

    this.room.onPeerStream = (stream, peerId) => {
      this.handleRemoteStream(peerId, stream);
    };

    this.profileAction.onMessage = (data, { peerId }) => {
      const current = this.peerStates.get(peerId) || {};
      const next = { ...current, nickname: data?.nickname || `Peer-${peerId.slice(0, 4)}` };
      this.peerStates.set(peerId, next);
      this.callbacks.onPeerMeta?.(peerId, next);
      if (data?.ready && this.screenStream) {
        this.sendScreenToPeer(peerId);
      }
    };

    this.requestScreenAction.onMessage = (_, { peerId }) => {
      if (this.screenStream) {
        this.sendScreenToPeer(peerId, true);
      }
    };

    this.screenStateAction.onMessage = (data, { peerId }) => {
      const sharing = Boolean(data?.sharing);
      const current = this.peerStates.get(peerId) || {};
      const next = { ...current, sharing };
      this.peerStates.set(peerId, next);
      this.callbacks.onPeerMeta?.(peerId, next);
      if (sharing) {
        this.scheduleScreenRetry(peerId, 0);
      } else {
        this.clearRetryTimer(peerId);
        this.seenStreams.delete(peerId);
        this.callbacks.onPeerScreenEnded?.(peerId);
      }
    };
  }

  updateNickname(nickname) {
    this.nickname = nickname;
    this.profileAction?.send({ nickname });
  }

  async startScreenShare(options) {
    if (!navigator.mediaDevices?.getDisplayMedia) {
      throw new Error('Seu navegador não suporta compartilhamento de tela (getDisplayMedia).');
    }

    this.screenOptions = { ...this.screenOptions, ...options };
    const preset = RESOLUTION_PRESETS[this.screenOptions.resolution] || RESOLUTION_PRESETS['1080p'];
    const fps = Number(this.screenOptions.fps) || 60;

    let stream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: preset.width },
          height: { ideal: preset.height },
          frameRate: { ideal: fps, max: fps },
        },
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    } catch (err) {
      throw new Error(mapDisplayError(err));
    }

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      if ('contentHint' in videoTrack) {
        videoTrack.contentHint = 'motion';
      }
      videoTrack.addEventListener('ended', () => {
        this.stopScreenShare();
      });
    }

    this.screenStream = stream;
    this.sentScreenToPeers.clear();
    if (this.room) {
      this.screenStateAction?.send({ sharing: true });
      const peers = Object.keys(this.room.getPeers());
      await Promise.all(peers.map((peerId) => this.sendScreenToPeer(peerId)));
    }

    this.callbacks.onLocalScreenChange?.(stream);
    return stream;
  }

  async updateScreenParams(options) {
    this.screenOptions = { ...this.screenOptions, ...options };
    if (!this.screenStream) return;

    const preset = RESOLUTION_PRESETS[this.screenOptions.resolution] || RESOLUTION_PRESETS['1080p'];
    const fps = Number(this.screenOptions.fps) || 60;
    const videoTrack = this.screenStream.getVideoTracks()[0];

    if (videoTrack?.applyConstraints) {
      try {
        await videoTrack.applyConstraints({
          width: { ideal: preset.width },
          height: { ideal: preset.height },
          frameRate: { ideal: fps, max: fps },
        });
      } catch {
        // Ignore constraint errors on active display track
      }
    }

    await this.applyScreenParamsToAllPeers();
  }

  async applyScreenParamsToAllPeers() {
    if (!this.room || !this.screenStream) return;
    const peers = this.room.getPeers();
    await Promise.all(Object.keys(peers).map((peerId) => this.applyScreenBitrateToPeer(peerId)));
  }

  async applyScreenBitrateToPeer(peerId) {
    if (!this.room || !this.screenStream) return;
    const pc = this.room.getPeers()[peerId];
    if (!pc) return;

    const screenVideoTrack = this.screenStream.getVideoTracks()[0];
    if (!screenVideoTrack) return;

    const sender = pc.getSenders().find((s) => s.track && s.track.id === screenVideoTrack.id);
    if (!sender) return;

    const maxBitrate = Number(this.screenOptions.bitrate) || 6000000;
    const maxFramerate = Number(this.screenOptions.fps) || 60;

    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      params.encodings[0].maxBitrate = maxBitrate;
      params.encodings[0].maxFramerate = maxFramerate;
      await sender.setParameters(params);
    } catch {
      try {
        const fallback = sender.getParameters();
        if (!fallback.encodings || fallback.encodings.length === 0) {
          fallback.encodings = [{}];
        }
        fallback.encodings[0].maxBitrate = maxBitrate;
        await sender.setParameters(fallback);
      } catch {
        // Ignore if browser restricts sender parameters
      }
    }
  }

  stopScreenShare() {
    if (!this.screenStream) return;
    const stream = this.screenStream;
    this.screenStream = null;
    this.sentScreenToPeers.clear();

    if (this.room) {
      try {
        this.room.removeStream(stream);
        this.screenStateAction?.send({ sharing: false });
      } catch {
        // Ignore if room already closed
      }
    }

    stream.getTracks().forEach((t) => t.stop());
    this.callbacks.onLocalScreenChange?.(null);
  }

  startIceMonitor() {
    this.stopIceMonitor();
    this.iceMonitorTimer = window.setInterval(async () => {
      if (!this.room) return;
      const peers = this.room.getPeers();
      const now = Date.now();

      for (const [peerId, pc] of Object.entries(peers)) {
        const iceState = pc.iceConnectionState;
        let status = 'connecting';

        if (iceState === 'connected' || iceState === 'completed') {
          this.iceCheckingSince.delete(peerId);
          status = await this.detectConnectionKind(pc);
        } else if (iceState === 'failed') {
          status = 'error';
          this.notifyIceIssue();
        } else if (iceState === 'disconnected' || iceState === 'closed') {
          status = 'disconnected';
        } else {
          const startedAt = this.iceCheckingSince.get(peerId) || now;
          if (now - startedAt > 11000) {
            this.notifyIceIssue();
          }
        }

        const prev = this.peerStates.get(peerId);
        if (prev && prev.iceStatus !== status) {
          prev.iceStatus = status;
          this.peerStates.set(peerId, prev);
          this.callbacks.onPeerMeta?.(peerId, prev);
        }
      }

      this.callbacks.onConnectionSummary?.(this.peerStates);
    }, 2000);
  }

  async detectConnectionKind(pc) {
    try {
      const stats = await pc.getStats();
      for (const report of stats.values()) {
        if (report.type === 'candidate-pair' && report.state === 'succeeded') {
          const local = stats.get(report.localCandidateId);
          const remote = stats.get(report.remoteCandidateId);
          if (local?.candidateType === 'relay' || remote?.candidateType === 'relay') {
            return 'relay';
          }
          return 'direct';
        }
      }
    } catch {
      // Ignore getStats errors
    }
    return 'direct';
  }

  notifyIceIssue() {
    if (this.iceFailureNotified) return;
    this.iceFailureNotified = true;
    this.callbacks.onIceFailure?.();
  }

  stopIceMonitor() {
    if (this.iceMonitorTimer !== null) {
      clearInterval(this.iceMonitorTimer);
      this.iceMonitorTimer = null;
    }
  }

  async leave() {
    this.stopIceMonitor();
    this.stopScreenShare();

    if (this.room) {
      const peers = this.room.getPeers();
      try {
        await this.room.leave();
      } catch {
        // Ignore leave errors
      }
      for (const pc of Object.values(peers)) {
        try {
          pc.close();
        } catch {
          // Ignore close errors
        }
      }
      this.room = null;
    }

    this.peerStates.clear();
    this.seenStreams.clear();
    this.sentScreenToPeers.clear();
    for (const timer of this.retryTimers.values()) {
      clearTimeout(timer);
    }
    this.retryTimers.clear();
    this.iceCheckingSince.clear();
    this.roomId = null;
  }

  clearRetryTimer(peerId) {
    const timer = this.retryTimers.get(peerId);
    if (timer) {
      clearTimeout(timer);
      this.retryTimers.delete(peerId);
    }
  }

  scheduleScreenRetry(peerId, attempt) {
    this.clearRetryTimer(peerId);
    if (attempt >= 3) return;
    const seen = this.seenStreams.get(peerId);
    if (seen && seen.size > 0) return;

    const timer = setTimeout(() => {
      this.retryTimers.delete(peerId);
      if (!this.room || !this.peerStates.has(peerId)) return;
      const state = this.peerStates.get(peerId);
      const currentSeen = this.seenStreams.get(peerId);
      if (!state?.sharing || (currentSeen && currentSeen.size > 0)) return;
      this.requestScreenAction?.send({ retry: attempt + 1 }, { target: peerId });
      this.scheduleScreenRetry(peerId, attempt + 1);
    }, 3500);
    this.retryTimers.set(peerId, timer);
  }

  async waitForStableSignaling(pc, timeoutMs = 3000) {
    const start = Date.now();
    while (pc.signalingState !== 'stable' && Date.now() - start < timeoutMs) {
      if (pc.connectionState === 'closed') return false;
      await new Promise((r) => setTimeout(r, 150));
    }
    return pc.signalingState === 'stable';
  }

  async sendScreenToPeer(peerId, forceResend = false) {
    if (!this.room || !this.screenStream || !this.peerStates.has(peerId)) return;
    if (!forceResend && this.sentScreenToPeers.has(peerId)) return;

    const pc = this.room.getPeers()[peerId];
    if (!pc) return;

    await this.waitForStableSignaling(pc);
    if (!this.room || !this.screenStream || !this.peerStates.has(peerId)) return;

    try {
      if (forceResend && this.sentScreenToPeers.has(peerId)) {
        this.room.removeStream(this.screenStream, { target: peerId });
        await new Promise((r) => setTimeout(r, 300));
        await this.waitForStableSignaling(pc);
      }
      if (!this.room || !this.screenStream || !this.peerStates.has(peerId)) return;
      await Promise.all(
        this.room.addStream(this.screenStream, { target: peerId, metadata: { kind: 'screen' } })
      );
      this.sentScreenToPeers.add(peerId);
      setTimeout(() => this.applyScreenBitrateToPeer(peerId), 300);
    } catch {
      // Ignore if peer disconnected mid-renegotiation
    }
  }

  handleRemoteStream(peerId, stream) {
    if (!stream) return;
    if (stream.getVideoTracks().length === 0) {
      stream.addEventListener(
        'addtrack',
        () => {
          this.handleRemoteStream(peerId, stream);
        },
        { once: true }
      );
      return;
    }

    this.clearRetryTimer(peerId);

    let seen = this.seenStreams.get(peerId);
    if (!seen) {
      seen = new Set();
      this.seenStreams.set(peerId, seen);
    }
    if (seen.has(stream.id)) return;
    seen.add(stream.id);

    this.callbacks.onPeerStream?.(peerId, stream);

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.addEventListener('ended', () => {
        seen.delete(stream.id);
        this.callbacks.onPeerScreenEnded?.(peerId, stream.id);
      });
    }
  }
}
