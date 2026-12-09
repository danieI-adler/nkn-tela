import { APP_ID, RESOLUTION_PRESETS, TRYSTERO_VERSION, buildIceServers } from './config.js';
import { mapMediaError } from './audio.js';

export class P2PClient {
  constructor(callbacks) {
    this.callbacks = callbacks;
    this.room = null;
    this.roomId = null;
    this.selfId = null;
    this.nickname = 'Shinobi';

    this.voiceStream = null;
    this.screenStream = null;
    this.screenOptions = {
      resolution: '1080p',
      fps: 60,
      bitrate: 6000000,
    };

    this.profileAction = null;
    this.voiceStateAction = null;
    this.screenStateAction = null;

    this.selfVoiceState = { muted: false, deafened: false };
    this.peerStates = new Map();
    this.seenStreams = new Map();
    this.iceMonitorTimer = null;
    this.iceCheckingSince = new Map();
    this.iceFailureNotified = false;
  }

  async join(roomId, nickname, settings) {
    await this.leave();

    this.roomId = roomId;
    this.nickname = nickname;
    this.iceFailureNotified = false;

    const strategy = settings?.strategy || 'nostr';
    const moduleUrl = `https://esm.sh/trystero@${TRYSTERO_VERSION}/${strategy}`;
    const trystero = await import(moduleUrl);

    this.selfId = trystero.selfId;
    const iceServers = buildIceServers(settings);

    this.room = trystero.joinRoom(
      {
        appId: APP_ID,
        rtcConfig: { iceServers },
      },
      roomId
    );

    this.profileAction = this.room.makeAction('profile');
    this.voiceStateAction = this.room.makeAction('voiceState');
    this.screenStateAction = this.room.makeAction('screenState');

    this.bindRoomEvents();

    if (this.voiceStream) {
      this.room.addStream(this.voiceStream, { metadata: { kind: 'voice' } });
    }

    this.startIceMonitor();
    return this.selfId;
  }

  bindRoomEvents() {
    if (!this.room) return;

    this.room.onPeerJoin = (peerId) => {
      this.peerStates.set(peerId, {
        nickname: `Peer-${peerId.slice(0, 4)}`,
        muted: false,
        deafened: false,
        sharing: false,
        iceStatus: 'connecting',
      });
      this.iceCheckingSince.set(peerId, Date.now());

      this.profileAction?.send({ nickname: this.nickname }, { target: peerId });
      this.voiceStateAction?.send(this.selfVoiceState, { target: peerId });
      this.screenStateAction?.send({ sharing: Boolean(this.screenStream) }, { target: peerId });

      if (this.voiceStream) {
        this.room.addStream(this.voiceStream, { target: peerId, metadata: { kind: 'voice' } });
      }
      if (this.screenStream) {
        setTimeout(async () => {
          if (!this.room || !this.screenStream || !this.peerStates.has(peerId)) return;
          try {
            await Promise.all(
              this.room.addStream(this.screenStream, { target: peerId, metadata: { kind: 'screen' } })
            );
            await this.applyScreenBitrateToPeer(peerId);
          } catch {
            // Ignore if peer disconnected before staggered screen send
          }
        }, 600);
      }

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
      this.peerStates.delete(peerId);
      this.seenStreams.delete(peerId);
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
    };

    this.voiceStateAction.onMessage = (data, { peerId }) => {
      const current = this.peerStates.get(peerId) || {};
      const next = {
        ...current,
        muted: Boolean(data?.muted),
        deafened: Boolean(data?.deafened),
      };
      this.peerStates.set(peerId, next);
      this.callbacks.onPeerMeta?.(peerId, next);
    };

    this.screenStateAction.onMessage = (data, { peerId }) => {
      const sharing = Boolean(data?.sharing);
      const current = this.peerStates.get(peerId) || {};
      const next = { ...current, sharing };
      this.peerStates.set(peerId, next);
      this.callbacks.onPeerMeta?.(peerId, next);
      if (!sharing) {
        this.callbacks.onPeerScreenEnded?.(peerId);
      }
    };
  }

  setVoiceStream(stream) {
    this.voiceStream = stream;
    if (this.room && stream) {
      this.room.addStream(stream, { metadata: { kind: 'voice' } });
    }
  }

  async replaceMicTrack(newStream) {
    const newTrack = newStream.getAudioTracks()[0];
    const oldTrack = this.voiceStream?.getAudioTracks()[0];

    if (this.voiceStream) {
      this.voiceStream.getTracks().forEach((t) => t.stop());
    }
    this.voiceStream = newStream;

    if (newTrack) {
      newTrack.enabled = !this.selfVoiceState.muted && !this.selfVoiceState.deafened;
    }

    if (this.room && oldTrack && newTrack) {
      try {
        await Promise.all(this.room.replaceTrack(oldTrack, newTrack));
      } catch {
        this.room.addStream(newStream, { metadata: { kind: 'voice' } });
      }
    } else if (this.room && newStream) {
      this.room.addStream(newStream, { metadata: { kind: 'voice' } });
    }
  }

  updateNickname(nickname) {
    this.nickname = nickname;
    this.profileAction?.send({ nickname });
  }

  setSelfVoiceState(muted, deafened) {
    this.selfVoiceState = { muted, deafened };
    const track = this.voiceStream?.getAudioTracks()[0];
    if (track) {
      track.enabled = !muted && !deafened;
    }
    this.voiceStateAction?.send(this.selfVoiceState);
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
      throw new Error(mapMediaError(err, 'compartilhamento de tela'));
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
    if (this.room) {
      await Promise.all(this.room.addStream(stream, { metadata: { kind: 'screen' } }));
      this.screenStateAction?.send({ sharing: true });
      await this.applyScreenParamsToAllPeers();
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

    if (this.voiceStream) {
      this.voiceStream.getTracks().forEach((t) => t.stop());
      this.voiceStream = null;
    }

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
    this.iceCheckingSince.clear();
    this.roomId = null;
  }

  handleRemoteStream(peerId, stream) {
    if (!stream) return;
    const hasVideo = stream.getVideoTracks().length > 0;
    const kind = hasVideo ? 'screen' : 'voice';
    const key = `${stream.id}:${kind}`;

    let seen = this.seenStreams.get(peerId);
    if (!seen) {
      seen = new Set();
      this.seenStreams.set(peerId, seen);
    }
    if (seen.has(key)) return;
    seen.add(key);

    this.callbacks.onPeerStream?.(peerId, stream, kind);

    if (hasVideo) {
      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.addEventListener('ended', () => {
          seen.delete(key);
          this.callbacks.onPeerScreenEnded?.(peerId, stream.id);
        });
      }
    }
  }
}
