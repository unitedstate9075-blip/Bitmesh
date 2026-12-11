import React, { useEffect, useRef, useState } from 'react';
import {
  Hash,
  Lock,
  Send,
  ShieldCheck,
  Radio,
  Sparkles,
  UserCheck,
  WifiOff,
  Globe,
} from 'lucide-react';
import { ChatMessage, MeshPacket, PeerNode, TransportLayer } from '../types/mesh';

interface MeshChatPaneProps {
  channels: string[];
  activeChannel: string;
  onSelectChannel: (channel: string) => void;
  messages: ChatMessage[];
  peers: PeerNode[];
  ttl: number;
  onChangeTtl: (ttl: number) => void;
  preferredTransport: TransportLayer;
  onChangeTransport: (t: TransportLayer) => void;
  offlineMode: boolean;
  onSendMessage: (text: string) => void;
  onInspectPacket: (packet: MeshPacket) => void;
  selectedPacketUuid?: string;
}

export const MeshChatPane: React.FC<MeshChatPaneProps> = ({
  channels,
  activeChannel,
  onSelectChannel,
  messages,
  peers,
  ttl,
  onChangeTtl,
  preferredTransport,
  onChangeTransport,
  offlineMode,
  onSendMessage,
  onInspectPacket,
  selectedPacketUuid,
}) => {
  const [draft, setDraft] = useState('');
  const listEndRef = useRef<HTMLDivElement>(null);

  const visibleMessages = messages.filter((m) => m.channel === activeChannel);
  const directPeers = peers.filter((p) => !p.isLocal);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [visibleMessages.length, activeChannel]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed) return;
    onSendMessage(trimmed);
    setDraft('');
  };

  const isDm = activeChannel.startsWith('dm:');
  const dmTargetId = isDm ? activeChannel.slice(3) : null;
  const dmPeer = dmTargetId ? peers.find((p) => p.id === dmTargetId) : null;

  return (
    <div className="flex flex-col h-full bg-[#0C0F14] border border-[#1E242E] rounded-xl overflow-hidden">
      {/* Channel & DM Strip */}
      <div className="px-3 py-2.5 border-b border-[#1E242E] bg-[#10141B] flex items-center gap-1.5 overflow-x-auto">
        {channels.map((ch) => {
          const active = ch === activeChannel;
          const unreadCount = messages.filter((m) => m.channel === ch).length;
          return (
            <button
              key={ch}
              onClick={() => onSelectChannel(ch)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono whitespace-nowrap transition-colors cursor-pointer ${
                active
                  ? 'bg-[#0F2B21] text-[#6EE7B7] border border-[#1D523D]'
                  : 'bg-[#151A22] text-[#8B949E] border border-[#1F2733] hover:text-[#E6EDF3]'
              }`}
            >
              <Hash className="w-3 h-3" />
              <span>{ch.replace(/^#/, '')}</span>
              <span className="text-[10px] opacity-60">{unreadCount}</span>
            </button>
          );
        })}

        <div className="h-4 w-px bg-[#222A36] mx-1 shrink-0" />

        {directPeers.map((peer) => {
          const dmKey = `dm:${peer.id}`;
          const active = activeChannel === dmKey;
          return (
            <button
              key={peer.id}
              onClick={() => onSelectChannel(dmKey)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono whitespace-nowrap transition-colors cursor-pointer ${
                active
                  ? 'bg-[#122638] text-[#7DD3FC] border border-[#234A6E]'
                  : 'bg-[#151A22] text-[#8B949E] border border-[#1F2733] hover:text-[#E6EDF3]'
              }`}
            >
              <Lock className="w-3 h-3" />
              <span>{peer.handle}</span>
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  peer.online ? 'bg-[#10B981]' : 'bg-[#4B5563]'
                }`}
              />
            </button>
          );
        })}
      </div>

      {/* Active channel banner */}
      <div className="px-3.5 py-2 border-b border-[#181E27] bg-[#0A0D12] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
        <div className="flex items-center gap-2 text-[#8B949E]">
          {isDm ? (
            <>
              <Lock className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span className="text-[#E6EDF3]">
                E2EE Direct Session with {dmPeer?.handle ?? dmTargetId}
              </span>
              {dmPeer && (
                <span className="text-[#6E7681]">
                  ({dmPeer.hopsFromLocal === Infinity ? 'unreachable' : `${dmPeer.hopsFromLocal} hop(s)`})
                </span>
              )}
            </>
          ) : (
            <>
              <Radio className="w-3.5 h-3.5 text-[#10B981]" />
              <span className="text-[#E6EDF3]">{activeChannel}</span>
              <span className="text-[#6E7681]">
                · Decentralized flood channel · {peers.filter((p) => p.online).length} active nodes
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {offlineMode ? (
            <span className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#271C12] text-[#FBBF24] border border-[#47331E]">
              <WifiOff className="w-3 h-3" />
              Radio Only
            </span>
          ) : (
            <span className="flex items-center gap-1 px-2 py-0.5 rounded bg-[#1D1631] text-[#C4B5FD] border border-[#342657]">
              <Globe className="w-3 h-3" />
              Nostr Hybrid
            </span>
          )}
        </div>
      </div>

      {/* Message feed */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
        {visibleMessages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center py-10 px-4">
            <Sparkles className="w-7 h-7 text-[#10B981]/50 mb-2" />
            <p className="text-sm font-mono text-[#E6EDF3]">Channel {activeChannel} is quiet</p>
            <p className="text-xs text-[#7D8590] mt-1 max-w-sm">
              Broadcast a signed packet over the local BLE / P2P_CLUSTER mesh, or try slash commands like{' '}
              <span className="font-mono text-[#38BDF8]">/who</span>,{' '}
              <span className="font-mono text-[#38BDF8]">/ping</span>, or{' '}
              <span className="font-mono text-[#38BDF8]">/ttl 2</span>.
            </p>
          </div>
        ) : (
          visibleMessages.map((msg) => {
            if (msg.isSystem) {
              return (
                <div
                  key={msg.id}
                  className="px-3 py-1.5 rounded-lg bg-[#11161E] border border-[#1D2532] text-[11px] font-mono text-[#8B949E]"
                >
                  <span className="text-[#38BDF8]">[SYS]</span> {msg.text}
                </div>
              );
            }

            const isSelected = msg.packetUuid === selectedPacketUuid;

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.isSelf ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[88%] sm:max-w-[78%] rounded-xl px-3.5 py-2.5 border transition-colors ${
                    msg.isSelf
                      ? 'bg-[#0F241D] border-[#1B4536] text-[#ECFDF5]'
                      : msg.transport === 'NOSTR_RELAY'
                        ? 'bg-[#1B152A] border-[#312550] text-[#EDE9FE]'
                        : 'bg-[#121720] border-[#212936] text-[#E6EDF3]'
                  } ${isSelected ? 'ring-1 ring-[#38BDF8]' : ''}`}
                >
                  <div className="flex items-center justify-between gap-3 mb-1">
                    <div className="flex items-center gap-1.5 font-mono text-[11px]">
                      <span
                        className={`font-semibold ${
                          msg.isSelf
                            ? 'text-[#34D399]'
                            : msg.transport === 'NOSTR_RELAY'
                              ? 'text-[#C4B5FD]'
                              : 'text-[#38BDF8]'
                        }`}
                      >
                        {msg.senderHandle}
                      </span>
                      <span className="text-[#6E7681]">{msg.senderId.slice(0, 6)}</span>
                      {msg.verified && (
                        <span title="ECDSA signature verified">
                          <ShieldCheck className="w-3 h-3 text-[#10B981]" />
                        </span>
                      )}
                      {msg.encrypted && (
                        <span title="Encrypted DM payload">
                          <Lock className="w-3 h-3 text-[#38BDF8]" />
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] font-mono text-[#6E7681]">
                      {new Date(msg.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                  </div>

                  <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                    {msg.text}
                  </p>

                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                    <span className="px-1.5 py-0.5 rounded bg-[#090B0E]/60 text-[#9CA3AF] border border-[#222B38]">
                      {msg.transport}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-[#090B0E]/60 text-[#34D399] border border-[#1E3B30]">
                      {msg.hops} {msg.hops === 1 ? 'hop' : 'hops'} · TTL {msg.ttlRemaining}
                    </span>
                    {msg.packet && (
                      <button
                        onClick={() => onInspectPacket(msg.packet!)}
                        className="px-1.5 py-0.5 rounded bg-[#0E1E2B] hover:bg-[#152B3D] text-[#7DD3FC] border border-[#22425D] cursor-pointer transition-colors"
                      >
                        Inspect {msg.packet.byteSize}B
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
        <div ref={listEndRef} />
      </div>

      {/* Composer + Transport & TTL Controls */}
      <div className="border-t border-[#1E242E] bg-[#10141B] p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
          <div className="flex items-center gap-1.5">
            <span className="text-[#7D8590]">TX Radio:</span>
            {(['NEARBY_CLUSTER', 'BLE_GATT'] as TransportLayer[]).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => onChangeTransport(t)}
                className={`px-2 py-0.5 rounded border cursor-pointer transition-colors ${
                  preferredTransport === t
                    ? 'bg-[#142921] border-[#215742] text-[#6EE7B7]'
                    : 'bg-[#151A22] border-[#222A36] text-[#8B949E]'
                }`}
              >
                {t === 'NEARBY_CLUSTER' ? 'P2P_CLUSTER' : 'RAW BLE GATT'}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[#7D8590]">TTL Hops:</span>
            <input
              type="range"
              min={1}
              max={7}
              value={ttl}
              onChange={(e) => onChangeTtl(Number(e.target.value))}
              className="w-20 accent-[#10B981] cursor-pointer"
            />
            <span className="w-4 text-right text-[#10B981] font-semibold">{ttl}</span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={
              isDm
                ? `Encrypted DM to ${dmPeer?.handle ?? dmTargetId}...`
                : `Broadcast to ${activeChannel} (or /who, /ping, /nick, /ttl)...`
            }
            className="flex-1 px-3.5 py-2.5 rounded-lg bg-[#090B0E] border border-[#222A36] focus:border-[#10B981] focus:outline-none text-sm text-[#E6EDF3] placeholder:text-[#5B6470] font-sans"
          />
          <button
            type="submit"
            disabled={!draft.trim()}
            className="flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-[#10B981] hover:bg-[#059669] disabled:opacity-40 disabled:pointer-events-none text-[#04120C] font-mono text-xs font-bold cursor-pointer transition-colors"
          >
            <Send className="w-3.5 h-3.5" />
            TX
          </button>
        </form>

        <div className="flex items-center justify-between text-[10px] font-mono text-[#6E7681]">
          <span className="flex items-center gap-1">
            <UserCheck className="w-3 h-3 text-[#38BDF8]" />
            Open a 2nd browser tab to pair over live BroadcastChannel RF mesh
          </span>
          <span>Commands: /who /ping /ttl N /nick NAME /clear</span>
        </div>
      </div>
    </div>
  );
};
