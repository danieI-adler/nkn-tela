function getInitials(name) {
  const clean = String(name || 'S').trim();
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text;
  return div.innerHTML;
}

function iceLabel(status) {
  switch (status) {
    case 'direct':
      return { text: 'P2P Direto', cls: 'badge-direct' };
    case 'relay':
      return { text: 'Relay TURN', cls: 'badge-relay' };
    case 'error':
      return { text: 'Falha ICE', cls: 'badge-error' };
    case 'disconnected':
      return { text: 'Desconectado', cls: 'badge-error' };
    default:
      return { text: 'Conectando', cls: 'badge-connecting' };
  }
}

export class UI {
  constructor() {
    this.el = {
      lobbyView: document.getElementById('lobby-view'),
      roomView: document.getElementById('room-view'),
      lobbyForm: document.getElementById('lobby-form'),
      nicknameInput: document.getElementById('nickname-input'),
      roomInput: document.getElementById('room-input'),
      randomRoomBtn: document.getElementById('random-room-btn'),
      joinBtn: document.getElementById('join-btn'),
      lobbySettingsBtn: document.getElementById('lobby-settings-btn'),

      roomBadge: document.getElementById('room-badge'),
      copyLinkBtn: document.getElementById('copy-link-btn'),
      connectionSummary: document.getElementById('connection-summary'),
      roomSettingsBtn: document.getElementById('room-settings-btn'),
      leaveBtn: document.getElementById('leave-btn'),

      alertBanner: document.getElementById('alert-banner'),
      alertMessage: document.getElementById('alert-message'),
      alertTurnBtn: document.getElementById('alert-turn-btn'),
      alertCloseBtn: document.getElementById('alert-close-btn'),

      roomGrid: document.getElementById('room-grid'),
      stagePanel: document.getElementById('stage-panel'),
      streamTabs: document.getElementById('stream-tabs'),
      stageVideoWrap: document.getElementById('stage-video-wrap'),
      stageVideo: document.getElementById('stage-video'),
      stageEmpty: document.getElementById('stage-empty'),
      emptyShareBtn: document.getElementById('empty-share-btn'),
      emptyCopyBtn: document.getElementById('empty-copy-btn'),
      stageToolbar: document.getElementById('stage-toolbar'),
      stagePresenter: document.getElementById('stage-presenter'),
      stageStats: document.getElementById('stage-stats'),
      screenMuteBtn: document.getElementById('screen-mute-btn'),
      screenVolume: document.getElementById('screen-volume'),
      theaterBtn: document.getElementById('theater-btn'),
      fullscreenBtn: document.getElementById('fullscreen-btn'),

      participantCount: document.getElementById('participant-count'),
      participantsList: document.getElementById('participants-list'),

      micBtn: document.getElementById('mic-btn'),
      deafenBtn: document.getElementById('deafen-btn'),
      micSelect: document.getElementById('mic-select'),
      screenBtn: document.getElementById('screen-btn'),
      resSelect: document.getElementById('res-select'),
      fpsSelect: document.getElementById('fps-select'),
      bitrateSelect: document.getElementById('bitrate-select'),

      settingsModal: document.getElementById('settings-modal'),
      settingsForm: document.getElementById('settings-form'),
      settingsCloseBtn: document.getElementById('settings-close-btn'),
      settingsCancelBtn: document.getElementById('settings-cancel-btn'),
      clearTurnBtn: document.getElementById('clear-turn-btn'),
      strategySelect: document.getElementById('strategy-select'),
      turnUrlsInput: document.getElementById('turn-urls-input'),
      turnUserInput: document.getElementById('turn-user-input'),
      turnPassInput: document.getElementById('turn-pass-input'),

      toastContainer: document.getElementById('toast-container'),
      remoteAudioBin: document.getElementById('remote-audio-bin'),
    };

    this.audioElements = new Map();
    this.peerVolumes = new Map();
    this.isDeafened = false;
    this.screenMuted = false;
    this.screenVolumeValue = 1;
    this.onPeerVolumeChange = null;
    this.onSelectStageStream = null;

    this.el.stageVideo.addEventListener('click', () => {
      if (this.el.stageVideo.paused && this.el.stageVideo.srcObject) {
        this.el.stageVideo.play().catch(() => {});
      }
    });
  }

  showLobby() {
    this.el.roomView.classList.add('hidden');
    this.el.lobbyView.classList.remove('hidden');
  }

  showRoom(roomId) {
    this.el.lobbyView.classList.add('hidden');
    this.el.roomView.classList.remove('hidden');
    this.el.roomBadge.textContent = roomId.toUpperCase();
  }

  setJoining(isJoining) {
    this.el.joinBtn.disabled = isJoining;
    this.el.joinBtn.textContent = isJoining ? 'Conectando...' : 'Entrar na Sala';
  }

  showToast(message, variant = 'crimson') {
    const toast = document.createElement('div');
    toast.className = `toast ${variant === 'gold' ? 'toast-gold' : ''}`;
    toast.textContent = message;
    this.el.toastContainer.appendChild(toast);
    setTimeout(() => toast.remove(), 3500);
  }

  showAlert(message, showTurnButton = false) {
    this.el.alertMessage.textContent = message;
    this.el.alertTurnBtn.classList.toggle('hidden', !showTurnButton);
    this.el.alertBanner.classList.remove('hidden');
  }

  hideAlert() {
    this.el.alertBanner.classList.add('hidden');
  }

  openSettings(settings) {
    this.el.strategySelect.value = settings.strategy || 'nostr';
    this.el.turnUrlsInput.value = settings.turnUrls || '';
    this.el.turnUserInput.value = settings.turnUsername || '';
    this.el.turnPassInput.value = settings.turnCredential || '';
    this.el.settingsModal.classList.remove('hidden');
  }

  closeSettings() {
    this.el.settingsModal.classList.add('hidden');
  }

  readSettingsForm() {
    return {
      strategy: this.el.strategySelect.value,
      turnUrls: this.el.turnUrlsInput.value,
      turnUsername: this.el.turnUserInput.value,
      turnCredential: this.el.turnPassInput.value,
    };
  }

  populateMicDevices(devices, activeDeviceId) {
    const select = this.el.micSelect;
    select.innerHTML = '';
    if (devices.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'Microfone padrão';
      select.appendChild(opt);
      return;
    }
    devices.forEach((device, idx) => {
      const opt = document.createElement('option');
      opt.value = device.deviceId;
      opt.textContent = device.label || `Microfone ${idx + 1}`;
      if (device.deviceId === activeDeviceId) opt.selected = true;
      select.appendChild(opt);
    });
  }

  updateVoiceControls(muted, deafened) {
    this.isDeafened = deafened;
    this.el.micBtn.textContent = muted ? 'Microfone Mutado' : 'Microfone Ativo';
    this.el.micBtn.classList.toggle('is-active-danger', muted);

    this.el.deafenBtn.textContent = deafened ? 'Áudio Silenciado' : 'Ouvindo';
    this.el.deafenBtn.classList.toggle('is-active-gold', deafened);

    for (const audio of this.audioElements.values()) {
      audio.muted = deafened;
    }
    this.syncStageAudio();
  }

  updateScreenButton(isSharing) {
    this.el.screenBtn.textContent = isSharing ? 'Parar Compartilhamento' : 'Compartilhar Tela';
    this.el.screenBtn.classList.toggle('btn-gold', isSharing);
    this.el.screenBtn.classList.toggle('btn-crimson', !isSharing);
  }

  attachPeerAudio(peerId, stream) {
    let audio = this.audioElements.get(peerId);
    if (!audio) {
      audio = document.createElement('audio');
      audio.autoplay = true;
      audio.playsInline = true;
      audio.dataset.peerId = peerId;
      this.el.remoteAudioBin.appendChild(audio);
      this.audioElements.set(peerId, audio);
    }
    audio.srcObject = stream;
    const vol = this.peerVolumes.get(peerId) ?? 1;
    audio.volume = vol;
    audio.muted = this.isDeafened;
    audio.play().catch(() => {
      this.showAlert('O navegador bloqueou a reprodução automática de áudio. Clique na página para liberar.', false);
    });
  }

  removePeerAudio(peerId) {
    const audio = this.audioElements.get(peerId);
    if (!audio) return;
    audio.srcObject = null;
    audio.remove();
    this.audioElements.delete(peerId);
  }

  setPeerVolume(peerId, volume01) {
    const clamped = Math.max(0, Math.min(1, volume01));
    this.peerVolumes.set(peerId, clamped);
    const audio = this.audioElements.get(peerId);
    if (audio) {
      audio.volume = clamped;
    }
  }

  syncStageAudio() {
    const video = this.el.stageVideo;
    const isLocal = video.dataset.isLocal === 'true';
    video.muted = isLocal || this.isDeafened || this.screenMuted;
    video.volume = this.screenVolumeValue;
    this.el.screenMuteBtn.textContent = this.screenMuted ? 'Tela Muda' : 'Som Tela';
    this.el.screenMuteBtn.classList.toggle('is-active-danger', this.screenMuted);
  }

  renderStage(streamsMap, activeKey) {
    const entries = Array.from(streamsMap.entries());
    const tabs = this.el.streamTabs;
    tabs.innerHTML = '';

    if (entries.length === 0) {
      tabs.classList.add('hidden');
      this.el.stageVideo.srcObject = null;
      this.el.stageVideo.dataset.isLocal = 'false';
      this.el.stageEmpty.classList.remove('hidden');
      this.el.stageToolbar.classList.add('hidden');
      this.el.stageStats.textContent = '---';
      return;
    }

    if (entries.length > 1) {
      tabs.classList.remove('hidden');
      entries.forEach(([key, item]) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `stream-tab ${key === activeKey ? 'active' : ''}`;
        btn.textContent = item.label;
        btn.addEventListener('click', () => this.onSelectStageStream?.(key));
        tabs.appendChild(btn);
      });
    } else {
      tabs.classList.add('hidden');
    }

    const active = streamsMap.get(activeKey) || entries[0][1];
    this.el.stageEmpty.classList.add('hidden');
    this.el.stageToolbar.classList.remove('hidden');
    this.el.stagePresenter.textContent = active.label;

    if (this.el.stageVideo.srcObject !== active.stream) {
      this.el.stageVideo.srcObject = active.stream;
      this.el.stageVideo.dataset.isLocal = active.isLocal ? 'true' : 'false';
      this.syncStageAudio();
      this.el.stageVideo.play().catch(() => {
        if (!this.screenMuted && !active.isLocal) {
          this.screenMuted = true;
          this.syncStageAudio();
          this.el.stageVideo.play().catch(() => {});
          this.showToast('Vídeo iniciado sem som (política do navegador). Clique em "Tela Muda" para ativar o áudio.', 'gold');
        }
      });
    } else {
      this.el.stageVideo.dataset.isLocal = active.isLocal ? 'true' : 'false';
      this.syncStageAudio();
    }

    this.updateStageStats();
  }

  updateStageStats() {
    const video = this.el.stageVideo;
    if (!video.srcObject) return;
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (w && h) {
      this.el.stageStats.textContent = `${w}x${h}`;
    } else {
      this.el.stageStats.textContent = 'Carregando vídeo...';
    }
  }

  renderParticipants(selfInfo, peerStates) {
    const list = this.el.participantsList;
    list.innerHTML = '';

    const total = 1 + peerStates.size;
    this.el.participantCount.textContent = String(total);

    // Self card
    list.appendChild(
      this.createParticipantCard({
        id: 'self',
        name: `${selfInfo.nickname} (Você)`,
        isSelf: true,
        muted: selfInfo.muted,
        deafened: selfInfo.deafened,
        sharing: selfInfo.sharing,
        iceStatus: 'direct',
      })
    );

    // Peer cards
    for (const [peerId, state] of peerStates.entries()) {
      list.appendChild(
        this.createParticipantCard({
          id: peerId,
          name: state.nickname || `Peer-${peerId.slice(0, 4)}`,
          isSelf: false,
          muted: state.muted,
          deafened: state.deafened,
          sharing: state.sharing,
          iceStatus: state.iceStatus || 'connecting',
        })
      );
    }
  }

  createParticipantCard(p) {
    const card = document.createElement('div');
    card.className = 'participant-card';
    card.dataset.participantId = p.id;

    const status = iceLabel(p.iceStatus);
    const volPercent = Math.round((this.peerVolumes.get(p.id) ?? 1) * 100);

    const badges = [];
    if (!p.isSelf) {
      badges.push(`<span class="mini-badge ${status.cls}">${status.text}</span>`);
    } else {
      badges.push('<span class="mini-badge badge-direct">Local</span>');
    }
    if (p.muted) badges.push('<span class="mini-badge">Mutado</span>');
    if (p.deafened) badges.push('<span class="mini-badge">Surdo</span>');
    if (p.sharing) badges.push('<span class="mini-badge badge-screen">Tela</span>');

    card.innerHTML = `
      <div class="participant-top">
        <div class="participant-avatar">${escapeHtml(getInitials(p.name))}</div>
        <div class="participant-info">
          <div class="participant-name-row">
            <span class="participant-name">${escapeHtml(p.name)}</span>
          </div>
          <div class="participant-badges">${badges.join('')}</div>
        </div>
      </div>
      <div class="level-meter"><div class="level-meter-fill"></div></div>
      ${
        p.isSelf
          ? ''
          : `<div class="participant-volume-row">
               <span>Vol</span>
               <input type="range" min="0" max="100" value="${volPercent}" class="nkn-range peer-vol-slider" aria-label="Volume de ${escapeHtml(p.name)}" />
               <span class="font-mono vol-val">${volPercent}%</span>
             </div>`
      }
    `;

    if (!p.isSelf) {
      const slider = card.querySelector('.peer-vol-slider');
      const valLabel = card.querySelector('.vol-val');
      slider?.addEventListener('input', (e) => {
        const pct = Number(e.target.value);
        valLabel.textContent = `${pct}%`;
        this.setPeerVolume(p.id, pct / 100);
        this.onPeerVolumeChange?.(p.id, pct / 100);
      });
    }

    return card;
  }

  updateSpeakingIndicator(id, isSpeaking, level) {
    const card = this.el.participantsList.querySelector(`[data-participant-id="${id}"]`);
    if (!card) return;
    card.classList.toggle('is-speaking', isSpeaking);
    const fill = card.querySelector('.level-meter-fill');
    if (fill) {
      fill.style.width = `${Math.round(level * 100)}%`;
    }
  }

  updateConnectionSummary(peerStates) {
    const pill = this.el.connectionSummary;
    if (peerStates.size === 0) {
      pill.textContent = 'Aguardando pares';
      pill.className = 'status-pill status-connecting';
      return;
    }

    const states = Array.from(peerStates.values()).map((s) => s.iceStatus);
    if (states.some((s) => s === 'error')) {
      pill.textContent = 'Falha ICE';
      pill.className = 'status-pill status-error';
    } else if (states.some((s) => s === 'relay')) {
      pill.textContent = `Conectado (${peerStates.size}) - TURN`;
      pill.className = 'status-pill status-relay';
    } else if (states.every((s) => s === 'direct')) {
      pill.textContent = `P2P Direto (${peerStates.size})`;
      pill.className = 'status-pill status-direct';
    } else {
      pill.textContent = `Conectando (${peerStates.size})`;
      pill.className = 'status-pill status-connecting';
    }
  }
}
