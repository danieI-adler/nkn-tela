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
      roomView: document.getElementById('room-view'),
      roomInputInline: document.getElementById('room-input-inline'),
      copyLinkBtn: document.getElementById('copy-link-btn'),
      newRoomBtn: document.getElementById('new-room-btn'),
      nicknameInputInline: document.getElementById('nickname-input-inline'),
      connectionSummary: document.getElementById('connection-summary'),
      roomSettingsBtn: document.getElementById('room-settings-btn'),

      alertBanner: document.getElementById('alert-banner'),
      alertMessage: document.getElementById('alert-message'),
      alertTurnBtn: document.getElementById('alert-turn-btn'),
      alertCloseBtn: document.getElementById('alert-close-btn'),

      roomGrid: document.getElementById('room-grid'),
      stagePanel: document.getElementById('stage-panel'),
      streamTabs: document.getElementById('stream-tabs'),
      stageVideoWrap: document.getElementById('stage-video-wrap'),
      stageVideo: document.getElementById('stage-video'),
      unmuteOverlayBtn: document.getElementById('unmute-overlay-btn'),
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
    };

    this.screenMuted = false;
    this.screenVolumeValue = 1;
    this.onSelectStageStream = null;

    this.el.stageVideo.addEventListener('click', () => {
      if (this.el.stageVideo.paused && this.el.stageVideo.srcObject) {
        this.el.stageVideo.play().catch(() => {});
      }
    });
  }

  setRoomCode(roomId) {
    this.el.roomInputInline.value = roomId;
  }

  setNickname(name) {
    this.el.nicknameInputInline.value = name;
  }

  setUnmuteOverlayVisible(visible) {
    this.el.unmuteOverlayBtn.classList.toggle('hidden', !visible);
  }

  resumeAllAudio() {
    if (this.el.stageVideo.srcObject && this.el.stageVideo.paused) {
      this.el.stageVideo.play().catch(() => {});
    }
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

  updateScreenButton(isSharing) {
    this.el.screenBtn.textContent = isSharing ? 'Parar Compartilhamento' : 'Compartilhar Tela';
    this.el.screenBtn.classList.toggle('btn-gold', isSharing);
    this.el.screenBtn.classList.toggle('btn-crimson', !isSharing);
  }

  syncStageAudio() {
    const video = this.el.stageVideo;
    const isLocal = video.dataset.isLocal === 'true';
    video.muted = isLocal || this.screenMuted;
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
      this.setUnmuteOverlayVisible(false);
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
          this.setUnmuteOverlayVisible(true);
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
    const badges = [];
    if (!p.isSelf) {
      badges.push(`<span class="mini-badge ${status.cls}">${status.text}</span>`);
    } else {
      badges.push('<span class="mini-badge badge-direct">Local</span>');
    }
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
    `;

    return card;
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
