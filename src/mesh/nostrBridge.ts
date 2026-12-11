import { NostrRelayStatus } from '../types/mesh';

export interface NostrRelayEvent {
  id: string;
  pubkey: string;
  created_at: number;
  kind: number;
  tags: string[][];
  content: string;
  relayUrl: string;
}

export const DEFAULT_NOSTR_RELAYS = [
  'wss://relay.damus.io',
  'wss://nos.lol',
];

export class NostrBridgeClient {
  private sockets = new Map<string, WebSocket>();
  private statuses = new Map<string, NostrRelayStatus>();
  private seenEventIds = new Set<string>();
  private activeHashtag = 'mesh';
  private onStatusChange: (statuses: NostrRelayStatus[]) => void;
  private onEvent: (ev: NostrRelayEvent) => void;
  private onLog: (summary: string, detail: string) => void;

  constructor(callbacks: {
    onStatusChange: (statuses: NostrRelayStatus[]) => void;
    onEvent: (ev: NostrRelayEvent) => void;
    onLog: (summary: string, detail: string) => void;
  }) {
    this.onStatusChange = callbacks.onStatusChange;
    this.onEvent = callbacks.onEvent;
    this.onLog = callbacks.onLog;

    for (const url of DEFAULT_NOSTR_RELAYS) {
      this.statuses.set(url, {
        url,
        state: 'disconnected',
        eventsRx: 0,
        eventsTx: 0,
      });
    }
  }

  getStatuses(): NostrRelayStatus[] {
    return Array.from(this.statuses.values());
  }

  connect(hashtag = 'mesh') {
    this.activeHashtag = hashtag.replace(/^#/, '') || 'mesh';
    for (const url of DEFAULT_NOSTR_RELAYS) {
      this.connectRelay(url);
    }
  }

  disconnect() {
    for (const [url, ws] of this.sockets.entries()) {
      try {
        ws.close(1000, 'Offline mode enabled');
      } catch {
        // Ignore close errors
      }
      const prev = this.statuses.get(url);
      if (prev) {
        this.statuses.set(url, { ...prev, state: 'disconnected', lastError: undefined });
      }
    }
    this.sockets.clear();
    this.emitStatuses();
  }

  private connectRelay(url: string) {
    const existing = this.sockets.get(url);
    if (existing && (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING)) {
      return;
    }

    this.updateStatus(url, { state: 'connecting', lastError: undefined });

    try {
      const ws = new WebSocket(url);
      this.sockets.set(url, ws);

      ws.onopen = () => {
        this.updateStatus(url, { state: 'connected', lastError: undefined });
        const subId = `bitmesh_${this.activeHashtag}`;
        const since = Math.floor(Date.now() / 1000) - 3600 * 6;
        const req = JSON.stringify([
          'REQ',
          subId,
          {
            kinds: [1],
            '#t': [this.activeHashtag, 'bitchat'],
            since,
            limit: 8,
          },
        ]);
        ws.send(req);
        this.onLog(`NOSTR_SUB ${url}`, `Subscribed #${this.activeHashtag} (NIP-01 REQ)`);
      };

      ws.onmessage = (msg) => {
        try {
          const parsed = JSON.parse(String(msg.data));
          if (!Array.isArray(parsed)) return;

          if (parsed[0] === 'EVENT' && parsed[2]) {
            const ev = parsed[2] as NostrRelayEvent;
            if (!ev.id || this.seenEventIds.has(ev.id)) return;
            this.seenEventIds.add(ev.id);

            const prev = this.statuses.get(url);
            if (prev) {
              this.statuses.set(url, { ...prev, eventsRx: prev.eventsRx + 1 });
              this.emitStatuses();
            }

            this.onEvent({ ...ev, relayUrl: url });
          } else if (parsed[0] === 'EOSE') {
            this.onLog(`NOSTR_EOSE ${url}`, `End of stored events for #${this.activeHashtag}`);
          }
        } catch {
          // Ignore malformed relay frames
        }
      };

      ws.onerror = () => {
        this.updateStatus(url, {
          state: 'error',
          lastError: 'WebSocket connection blocked or unavailable',
        });
      };

      ws.onclose = () => {
        this.sockets.delete(url);
        const curr = this.statuses.get(url);
        if (curr && curr.state !== 'error') {
          this.updateStatus(url, { state: 'disconnected' });
        }
      };
    } catch {
      this.updateStatus(url, {
        state: 'error',
        lastError: 'Failed to initialize WebSocket',
      });
    }
  }

  private updateStatus(url: string, patch: Partial<NostrRelayStatus>) {
    const prev = this.statuses.get(url) ?? {
      url,
      state: 'disconnected',
      eventsRx: 0,
      eventsTx: 0,
    };
    this.statuses.set(url, { ...prev, ...patch });
    this.emitStatuses();
  }

  private emitStatuses() {
    this.onStatusChange(this.getStatuses());
  }
}
