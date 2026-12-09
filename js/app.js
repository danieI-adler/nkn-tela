import {
  generateRoomSlug,
  loadNickname,
  loadSettings,
  sanitizeRoomSlug,
  saveNickname,
  saveSettings,
} from './config.js';
import { VoiceActivityMonitor, acquireMicStream, listAudioInputs, mapMediaError } from './audio.js';
import { P2PClient } from './webrtc.js';
import { UI } from './ui.js';

const ui = new UI();
const voiceMonitor = new VoiceActivityMonitor((id, isSpeaking, level) => {
  ui.updateSpeakingIndicator(id, isSpeaking, level);
});

let settings = loadSettings();
let currentRoomId = null;
let currentNickname = loadNickname() || 'Shinobi';
let isMuted = false;
let isDeafened = false;
let activeMicDeviceId = '';

// Map<key, { stream, label, isLocal, peerId }>
const stageStreams = new Map();
let activeStageKey = null;

const p2p = new P2PClient({
  onPeerJoin: () => {
    refreshParticipants();
    ui.updateConnectionSummary(p2p.peerStates);
  },
  onPeerLeave: (peerId) => {
    voiceMonitor.remove(peerId);
    ui.removePeerAudio(peerId);
    removePeerScreen(peerId);
    refreshParticipants();
    ui.updateConnectionSummary(p2p.peerStates);
  },
  onPeerMeta: () => {
    refreshParticipants();
    ui.updateConnectionSummary(p2p.peerStates);
  },
  onPeerStream: (peerId, stream, kind) => {
    if (kind === 'screen') {
      const peerName = p2p.peerStates.get(peerId)?.nickname || `Peer-${peerId.slice(0, 4)}`;
      const key = `screen:${peerId}`;
      stageStreams.set(key, {
        stream,
        label: `Tela de ${peerName}`,
        isLocal: false,
        peerId,
      });
      if (!activeStageKey) activeStageKey = key;
      ui.renderStage(stageStreams, activeStageKey);
    } else {
      ui.attachPeerAudio(peerId, stream);
      voiceMonitor.attach(peerId, stream);
    }
  },
  onPeerScreenEnded: (peerId) => {
    removePeerScreen(peerId);
  },
  onLocalScreenChange: (stream) => {
    const key = 'screen:self';
    if (stream) {
      stageStreams.set(key, {
        stream,
        label: `${currentNickname} (Sua Tela)`,
        isLocal: true,
        peerId: 'self',
      });
      activeStageKey = key;
    } else {
      stageStreams.delete(key);
      if (activeStageKey === key) {
        activeStageKey = stageStreams.keys().next().value || null;
      }
    }
    ui.updateScreenButton(Boolean(stream));
    ui.renderStage(stageStreams, activeStageKey);
    refreshParticipants();
  },
  onConnectionSummary: (peerStates) => {
    ui.updateConnectionSummary(peerStates);
  },
  onIceFailure: () => {
    ui.showAlert(
      'Conexão P2P bloqueada por NAT restrito/CGNAT. Configure um servidor TURN gratuito nas configurações.',
      true
    );
  },
});

function removePeerScreen(peerId) {
  const key = `screen:${peerId}`;
  if (!stageStreams.has(key)) return;
  stageStreams.delete(key);
  if (activeStageKey === key) {
    activeStageKey = stageStreams.keys().next().value || null;
  }
  ui.renderStage(stageStreams, activeStageKey);
}

function refreshParticipants() {
  ui.renderParticipants(
    {
      nickname: currentNickname,
      muted: isMuted,
      deafened: isDeafened,
      sharing: Boolean(p2p.screenStream),
    },
    p2p.peerStates
  );
}

async function refreshMicList() {
  try {
    const devices = await listAudioInputs();
    ui.populateMicDevices(devices, activeMicDeviceId);
  } catch {
    // Ignore device enumeration errors
  }
}

async function enterRoom(roomSlug, nickname) {
  const cleanRoom = sanitizeRoomSlug(roomSlug);
  if (!cleanRoom) {
    ui.showToast('Informe um nome de sala válido.');
    return;
  }

  currentNickname = nickname.trim() || 'Shinobi';
  saveNickname(currentNickname);
  ui.setJoining(true);
  ui.hideAlert();

  try {
    const micStream = await acquireMicStream(activeMicDeviceId);
    const track = micStream.getAudioTracks()[0];
    if (track?.getSettings) {
      activeMicDeviceId = track.getSettings().deviceId || '';
    }
    p2p.setVoiceStream(micStream);
    voiceMonitor.attach('self', micStream);
    await refreshMicList();
  } catch (err) {
    ui.showAlert(mapMediaError(err, 'microfone'), false);
  }

  try {
    currentRoomId = cleanRoom;
    if (window.location.hash !== `#${cleanRoom}`) {
      window.history.replaceState(null, '', `#${cleanRoom}`);
    }

    await p2p.join(cleanRoom, currentNickname, settings);
    ui.showRoom(cleanRoom);
    ui.updateVoiceControls(isMuted, isDeafened);
    ui.updateScreenButton(false);
    refreshParticipants();
    ui.updateConnectionSummary(p2p.peerStates);
    ui.renderStage(stageStreams, activeStageKey);
  } catch (err) {
    ui.showToast(`Falha ao conectar na sala: ${err?.message || 'erro desconhecido'}`);
  } finally {
    ui.setJoining(false);
  }
}

async function leaveRoom() {
  stageStreams.clear();
  activeStageKey = null;
  voiceMonitor.destroy();
  await p2p.leave();
  currentRoomId = null;
  isMuted = false;
  isDeafened = false;
  ui.hideAlert();
  ui.showLobby();
}

function getScreenQualityOptions() {
  return {
    resolution: ui.el.resSelect.value,
    fps: Number(ui.el.fpsSelect.value),
    bitrate: Number(ui.el.bitrateSelect.value),
  };
}

function initEventListeners() {
  // Initial lobby values
  ui.el.nicknameInput.value = currentNickname;
  const hashRoom = sanitizeRoomSlug(window.location.hash);
  ui.el.roomInput.value = hashRoom || generateRoomSlug();

  ui.el.randomRoomBtn.addEventListener('click', () => {
    ui.el.roomInput.value = generateRoomSlug();
  });

  ui.el.lobbyForm.addEventListener('submit', (e) => {
    e.preventDefault();
    enterRoom(ui.el.roomInput.value, ui.el.nicknameInput.value);
  });

  ui.el.leaveBtn.addEventListener('click', () => {
    leaveRoom();
  });

  const copyInvite = async () => {
    const url = `${window.location.origin}${window.location.pathname}#${currentRoomId || sanitizeRoomSlug(ui.el.roomInput.value)}`;
    try {
      await navigator.clipboard.writeText(url);
      ui.showToast('Link de convite copiado.', 'gold');
    } catch {
      ui.showToast('Não foi possível copiar o link.');
    }
  };

  ui.el.copyLinkBtn.addEventListener('click', copyInvite);
  ui.el.emptyCopyBtn.addEventListener('click', copyInvite);

  // Voice controls
  ui.el.micBtn.addEventListener('click', () => {
    isMuted = !isMuted;
    p2p.setSelfVoiceState(isMuted, isDeafened);
    ui.updateVoiceControls(isMuted, isDeafened);
    refreshParticipants();
  });

  ui.el.deafenBtn.addEventListener('click', () => {
    isDeafened = !isDeafened;
    p2p.setSelfVoiceState(isMuted, isDeafened);
    ui.updateVoiceControls(isMuted, isDeafened);
    refreshParticipants();
  });

  ui.el.micSelect.addEventListener('change', async (e) => {
    const deviceId = e.target.value;
    try {
      const nextStream = await acquireMicStream(deviceId);
      activeMicDeviceId = deviceId;
      await p2p.replaceMicTrack(nextStream);
      voiceMonitor.attach('self', nextStream);
      ui.showToast('Microfone alterado.', 'gold');
    } catch (err) {
      ui.showAlert(mapMediaError(err, 'microfone'), false);
    }
  });

  // Screen share controls
  const toggleScreenShare = async () => {
    if (p2p.screenStream) {
      p2p.stopScreenShare();
      return;
    }
    try {
      await p2p.startScreenShare(getScreenQualityOptions());
    } catch (err) {
      ui.showAlert(err.message, false);
    }
  };

  ui.el.screenBtn.addEventListener('click', toggleScreenShare);
  ui.el.emptyShareBtn.addEventListener('click', toggleScreenShare);

  const onQualityChange = () => {
    p2p.updateScreenParams(getScreenQualityOptions());
  };
  ui.el.resSelect.addEventListener('change', onQualityChange);
  ui.el.fpsSelect.addEventListener('change', onQualityChange);
  ui.el.bitrateSelect.addEventListener('change', onQualityChange);

  // Stage controls
  ui.onSelectStageStream = (key) => {
    activeStageKey = key;
    ui.renderStage(stageStreams, activeStageKey);
  };

  ui.el.stageVideo.addEventListener('loadedmetadata', () => ui.updateStageStats());
  ui.el.stageVideo.addEventListener('resize', () => ui.updateStageStats());

  ui.el.screenMuteBtn.addEventListener('click', () => {
    ui.screenMuted = !ui.screenMuted;
    ui.syncStageAudio();
  });

  ui.el.screenVolume.addEventListener('input', (e) => {
    ui.screenVolumeValue = Number(e.target.value) / 100;
    ui.syncStageAudio();
  });

  ui.el.theaterBtn.addEventListener('click', () => {
    const isTheater = ui.el.roomGrid.classList.toggle('theater-mode');
    ui.el.theaterBtn.textContent = isTheater ? 'Sair Teatro' : 'Modo Teatro';
  });

  ui.el.fullscreenBtn.addEventListener('click', () => {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      ui.el.stageVideoWrap.requestFullscreen?.().catch(() => {});
    }
  });

  // Alert banner
  ui.el.alertCloseBtn.addEventListener('click', () => ui.hideAlert());
  ui.el.alertTurnBtn.addEventListener('click', () => ui.openSettings(settings));

  // Settings modal
  ui.el.lobbySettingsBtn.addEventListener('click', () => ui.openSettings(settings));
  ui.el.roomSettingsBtn.addEventListener('click', () => ui.openSettings(settings));
  ui.el.settingsCloseBtn.addEventListener('click', () => ui.closeSettings());
  ui.el.settingsCancelBtn.addEventListener('click', () => ui.closeSettings());

  ui.el.clearTurnBtn.addEventListener('click', () => {
    ui.el.turnUrlsInput.value = '';
    ui.el.turnUserInput.value = '';
    ui.el.turnPassInput.value = '';
  });

  ui.el.settingsForm.addEventListener('submit', (e) => {
    e.preventDefault();
    settings = saveSettings(ui.readSettingsForm());
    ui.closeSettings();
    ui.showToast('Configurações de rede salvas.', 'gold');
  });

  // Hash navigation & cleanup
  window.addEventListener('hashchange', () => {
    const slug = sanitizeRoomSlug(window.location.hash);
    if (slug && !currentRoomId) {
      ui.el.roomInput.value = slug;
    }
  });

  navigator.mediaDevices?.addEventListener?.('devicechange', refreshMicList);

  const cleanupOnUnload = () => {
    p2p.leave();
    voiceMonitor.destroy();
  };
  window.addEventListener('beforeunload', cleanupOnUnload);
  window.addEventListener('pagehide', cleanupOnUnload);
}

initEventListeners();
