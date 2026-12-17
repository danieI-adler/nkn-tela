export const APP_ID = 'nkn-voice-p2p-v1';
export const TRYSTERO_VERSION = '0.25.4';
export const DEFAULT_ROOM = 'nkn';

export const FIXED_RELAYS = {
  mqtt: [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
    'wss://test.mosquitto.org:8081/mqtt',
  ],
  nostr: [
    'wss://nos.lol',
    'wss://relay.damus.io',
    'wss://purplerelay.com',
    'wss://nostr.vulpem.com',
  ],
};

export const DEFAULT_STUN_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
];

export const RESOLUTION_PRESETS = {
  '720p': { width: 1280, height: 720 },
  '1080p': { width: 1920, height: 1080 },
  '1440p': { width: 2560, height: 1440 },
};

export const BITRATE_PRESETS = {
  2500000: '2.5 Mbps',
  6000000: '6 Mbps',
  10000000: '10 Mbps',
};

const SETTINGS_KEY = 'nkn_tela_settings_v3';
const LEGACY_SETTINGS_KEY = 'nkn_voice_settings_v1';
const NICKNAME_KEY = 'nkn_voice_nickname_v1';

const DEFAULT_SETTINGS = {
  strategy: 'nostr',
  turnUrls: '',
  turnUsername: '',
  turnCredential: '',
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      const legacyRaw = localStorage.getItem(LEGACY_SETTINGS_KEY);
      if (legacyRaw) {
        const legacy = JSON.parse(legacyRaw);
        return {
          ...DEFAULT_SETTINGS,
          turnUrls: typeof legacy.turnUrls === 'string' ? legacy.turnUrls : '',
          turnUsername: typeof legacy.turnUsername === 'string' ? legacy.turnUsername : '',
          turnCredential: typeof legacy.turnCredential === 'string' ? legacy.turnCredential : '',
        };
      }
      return { ...DEFAULT_SETTINGS };
    }
    const parsed = JSON.parse(raw);
    return {
      strategy: ['nostr', 'mqtt', 'torrent'].includes(parsed.strategy) ? parsed.strategy : 'nostr',
      turnUrls: typeof parsed.turnUrls === 'string' ? parsed.turnUrls : '',
      turnUsername: typeof parsed.turnUsername === 'string' ? parsed.turnUsername : '',
      turnCredential: typeof parsed.turnCredential === 'string' ? parsed.turnCredential : '',
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  const next = {
    strategy: ['nostr', 'mqtt', 'torrent'].includes(settings.strategy) ? settings.strategy : 'nostr',
    turnUrls: String(settings.turnUrls || '').trim(),
    turnUsername: String(settings.turnUsername || '').trim(),
    turnCredential: String(settings.turnCredential || '').trim(),
  };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  return next;
}

export function loadNickname() {
  try {
    return localStorage.getItem(NICKNAME_KEY) || '';
  } catch {
    return '';
  }
}

export function saveNickname(name) {
  try {
    localStorage.setItem(NICKNAME_KEY, String(name || '').trim());
  } catch {
    // Ignore storage quota errors
  }
}

export function buildIceServers(settings) {
  const servers = [...DEFAULT_STUN_SERVERS];
  const rawUrls = String(settings?.turnUrls || '')
    .split(/[\n,]+/)
    .map((u) => u.trim())
    .filter(Boolean);

  if (rawUrls.length > 0) {
    const turnEntry = { urls: rawUrls.length === 1 ? rawUrls[0] : rawUrls };
    if (settings.turnUsername) turnEntry.username = settings.turnUsername;
    if (settings.turnCredential) turnEntry.credential = settings.turnCredential;
    servers.push(turnEntry);
  }
  return servers;
}

export function sanitizeRoomSlug(input) {
  return String(input || '')
    .trim()
    .toLowerCase()
    .replace(/^#/, '')
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

export function generateRoomSlug() {
  const prefixes = ['vila', 'shinobi', 'katana', 'kage', 'clan', 'dojo'];
  const prefix = prefixes[Math.floor(Math.random() * prefixes.length)];
  const code = Math.random().toString(36).slice(2, 6);
  return `${prefix}-${code}`;
}
