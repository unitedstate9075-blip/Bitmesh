import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  FolderTree,
  Layers,
  Smartphone,
} from 'lucide-react';
import { ANDROID_ARCHITECTURE_FILES, AndroidSourceFile } from '../data/androidArchitectureKit';

export const AndroidKitView: React.FC = () => {
  const [selectedId, setSelectedId] = useState<string>(ANDROID_ARCHITECTURE_FILES[1].id);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activeFile: AndroidSourceFile =
    ANDROID_ARCHITECTURE_FILES.find((f) => f.id === selectedId) ?? ANDROID_ARCHITECTURE_FILES[0];

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(activeFile.code);
      setCopiedId(activeFile.id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Fallback ignored
    }
  };

  const handleDownloadFile = (file: AndroidSourceFile) => {
    const filename = file.path.split('/').pop() || `${file.id}.kt`;
    const blob = new Blob([file.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadAllBundle = () => {
    const combined = ANDROID_ARCHITECTURE_FILES.map(
      (f) =>
        `// ============================================================================\n` +
        `// FILE: ${f.path}\n` +
        `// LAYER: ${f.layer}\n` +
        `// SUMMARY: ${f.summary}\n` +
        `// ============================================================================\n\n` +
        f.code +
        `\n\n`
    ).join('');

    const blob = new Blob([combined], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'BitMesh_Android_Kotlin_Architecture.kt.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="flex flex-col lg:flex-row gap-3 h-full min-h-0">
      {/* Left Sidebar: Module Tree */}
      <aside className="w-full lg:w-80 shrink-0 flex flex-col bg-[#0C0F14] border border-[#1E242E] rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-[#1E242E] bg-[#10141B] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FolderTree className="w-4 h-4 text-[#10B981]" />
            <span className="text-xs font-mono font-semibold uppercase tracking-wider text-[#E6EDF3]">
              Android Studio Kit
            </span>
          </div>
          <button
            onClick={handleDownloadAllBundle}
            className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-mono bg-[#0F2A20] hover:bg-[#163B2D] text-[#6EE7B7] border border-[#1E4A38] cursor-pointer transition-colors"
          >
            <Download className="w-3 h-3" />
            Export All
          </button>
        </div>

        <div className="p-3 border-b border-[#1E242E] bg-[#0B0E13] text-xs text-[#8B949E] leading-relaxed">
          Ready-to-paste Kotlin + Jetpack Compose modules implementing{' '}
          <span className="text-[#E6EDF3] font-mono">Strategy.P2P_CLUSTER</span>, raw{' '}
          <span className="text-[#E6EDF3] font-mono">BLE GATT</span> TTL/UUID deduplication, and{' '}
          <span className="text-[#E6EDF3] font-mono">OkHttp Nostr</span> relay bridging for Android phones, tablets, foldables, and ChromeOS.
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {ANDROID_ARCHITECTURE_FILES.map((file) => {
            const active = file.id === activeFile.id;
            const filename = file.path.split('/').pop();
            return (
              <button
                key={file.id}
                onClick={() => setSelectedId(file.id)}
                className={`w-full text-left p-2.5 rounded-lg border transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#131C26] border-[#284057] text-[#E6EDF3]'
                    : 'bg-transparent border-transparent hover:bg-[#12161E] text-[#9CA3AF]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileCode2
                      className={`w-4 h-4 shrink-0 ${
                        active ? 'text-[#38BDF8]' : 'text-[#6E7681]'
                      }`}
                    />
                    <span className="font-mono text-xs font-medium truncate">{filename}</span>
                  </div>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#161B24] text-[#8B949E] shrink-0">
                    {file.layer}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-[#7D8590] line-clamp-2">{file.summary}</p>
              </button>
            );
          })}
        </div>

        <div className="p-3 border-t border-[#1E242E] bg-[#10141B] space-y-1.5 text-[11px] font-mono text-[#7D8590]">
          <div className="flex items-center gap-1.5 text-[#E6EDF3]">
            <Layers className="w-3.5 h-3.5 text-[#A78BFA]" />
            <span>Gradle Dependencies Needed</span>
          </div>
          <div className="text-[10px] text-[#8B949E] leading-relaxed">
            com.google.android.gms:play-services-nearby
            <br />
            com.squareup.okhttp3:okhttp
            <br />
            androidx.compose.material3:material3-window-size-class
          </div>
        </div>
      </aside>

      {/* Code Viewer */}
      <section className="flex-1 flex flex-col min-w-0 bg-[#0C0F14] border border-[#1E242E] rounded-xl overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[#1E242E] bg-[#10141B]">
          <div className="flex items-center gap-2 min-w-0">
            <Smartphone className="w-4 h-4 text-[#38BDF8] shrink-0" />
            <span className="font-mono text-xs text-[#E6EDF3] truncate">{activeFile.path}</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleCopy}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono bg-[#161C24] hover:bg-[#1E2631] text-[#E6EDF3] border border-[#28313E] cursor-pointer transition-colors"
            >
              {copiedId === activeFile.id ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#10B981]" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5 text-[#8B949E]" />
                  Copy
                </>
              )}
            </button>

            <button
              onClick={() => handleDownloadFile(activeFile)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono bg-[#161C24] hover:bg-[#1E2631] text-[#38BDF8] border border-[#24364A] cursor-pointer transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Save File
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto bg-[#07090C] p-4">
          <pre className="font-mono text-xs leading-relaxed text-[#D1D5DB] whitespace-pre">
            {activeFile.code}
          </pre>
        </div>
      </section>
    </div>
  );
};
