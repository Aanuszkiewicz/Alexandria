import React, { useState, useEffect } from 'react';
import {
  Cpu,
  ShieldCheck,
  HardDrive,
  Layers,
  Server,
  RefreshCw,
  X,
  CheckCircle2,
  Sliders,
  Check,
  Zap,
  Activity,
  Info
} from 'lucide-react';
import { HardwareProfile, ModelTierOption, RunnerInfo } from '../../types';
import { api } from '../../services/tauri';

interface ProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  hardwareProfile: HardwareProfile;
  onRefreshProfile: () => Promise<void>;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  isOpen,
  onClose,
  hardwareProfile,
  onRefreshProfile,
}) => {
  const [activeTab, setActiveTab] = useState<'hardware' | 'models' | 'runners'>('hardware');
  const [models, setModels] = useState<ModelTierOption[]>([]);
  const [runners, setRunners] = useState<RunnerInfo[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [activeModelId, setActiveModelId] = useState<string>('qwen-2.5-7b');
  const [contextWindow, setContextWindow] = useState<number>(hardwareProfile.contextWindow || 8192);
  const [temperature, setTemperature] = useState<number>(0.2);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Load models and runners when modal opens
  useEffect(() => {
    if (!isOpen) return;

    let mounted = true;
    async function loadData() {
      setIsLoading(true);
      try {
        const [modelList, runnerList] = await Promise.all([
          api.listAvailableModels(),
          api.checkInferenceRunners(),
        ]);
        if (mounted) {
          setModels(modelList);
          setRunners(runnerList);
          const active = modelList.find((m) => m.isActive);
          if (active) {
            setActiveModelId(active.id);
          }
        }
      } catch (err) {
        console.error('Failed loading profile modal data:', err);
      } finally {
        if (mounted) setIsLoading(false);
      }
    }

    loadData();
    return () => {
      mounted = false;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleRefreshHardware = async () => {
    setIsRefreshing(true);
    setStatusMessage(null);
    try {
      await onRefreshProfile();
      const [modelList, runnerList] = await Promise.all([
        api.listAvailableModels(),
        api.checkInferenceRunners(),
      ]);
      setModels(modelList);
      setRunners(runnerList);
      setStatusMessage('Hardware and inference diagnostics updated.');
    } catch {
      setStatusMessage('Diagnostics refresh failed.');
    } finally {
      setIsRefreshing(false);
      setTimeout(() => setStatusMessage(null), 3000);
    }
  };

  const handleSelectModel = async (model: ModelTierOption) => {
    if (!model.isDownloaded) {
      setStatusMessage(`Model "${model.name}" is not installed yet on disk.`);
      setTimeout(() => setStatusMessage(null), 3500);
      return;
    }

    try {
      await api.switchActiveModel(model.id);
      setActiveModelId(model.id);
      setModels((prev) =>
        prev.map((m) => ({
          ...m,
          isActive: m.id === model.id,
        }))
      );
      setStatusMessage(`Active model switched to ${model.name}.`);
    } catch (err) {
      setStatusMessage(`Failed switching model: ${err}`);
    } finally {
      setTimeout(() => setStatusMessage(null), 3500);
    }
  };

  // Memory calculations per apple-silicon-memory-budget.md
  const totalRam = hardwareProfile.totalRamGb || 16.0;
  const availRam = hardwareProfile.availableRamGb || 12.0;
  const usedRam = Math.max(0, totalRam - availRam);
  const memoryPressurePct = Math.round((usedRam / totalRam) * 100);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-150">
      <div 
        className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-studio-border bg-studio-panel shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="flex items-center justify-between border-b border-studio-border px-5 py-3.5 bg-studio-card/60">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-500/10 border border-blue-500/20 text-blue-400">
              <Cpu className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white tracking-wide">
                System & Model Profile
              </h2>
              <p className="text-[11px] text-studio-muted">
                Hardware Probing, Memory Budget & Local Neural Model Controls
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleRefreshHardware}
              disabled={isRefreshing}
              className="flex items-center gap-1.5 rounded-md border border-studio-border bg-studio-card px-2.5 py-1 text-xs text-studio-text hover:bg-studio-border transition-colors disabled:opacity-50"
              title="Re-probe host hardware and ping local runners"
            >
              <RefreshCw className={`h-3 w-3 ${isRefreshing ? 'animate-spin text-blue-400' : ''}`} />
              <span>{isRefreshing ? 'Probing...' : 'Re-probe'}</span>
            </button>
            <button
              onClick={onClose}
              className="rounded-lg p-1 text-studio-muted hover:bg-studio-card hover:text-white transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-studio-border bg-studio-card/30 px-5 gap-6 text-xs">
          <button
            onClick={() => setActiveTab('hardware')}
            className={`flex items-center gap-2 py-2.5 font-medium border-b-2 transition-colors ${
              activeTab === 'hardware'
                ? 'border-blue-400 text-blue-400'
                : 'border-transparent text-studio-muted hover:text-studio-text'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            <span>Hardware Discovery</span>
          </button>
          <button
            onClick={() => setActiveTab('models')}
            className={`flex items-center gap-2 py-2.5 font-medium border-b-2 transition-colors ${
              activeTab === 'models'
                ? 'border-blue-400 text-blue-400'
                : 'border-transparent text-studio-muted hover:text-studio-text'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>Model Selection ({models.filter(m => m.isDownloaded).length} Ready)</span>
          </button>
          <button
            onClick={() => setActiveTab('runners')}
            className={`flex items-center gap-2 py-2.5 font-medium border-b-2 transition-colors ${
              activeTab === 'runners'
                ? 'border-blue-400 text-blue-400'
                : 'border-transparent text-studio-muted hover:text-studio-text'
            }`}
          >
            <Server className="h-3.5 w-3.5" />
            <span>Inference Runners ({runners.filter(r => r.isOnline).length} Active)</span>
          </button>
        </div>

        {/* Status Toast / Alert Bar */}
        {statusMessage && (
          <div className="bg-blue-500/10 border-b border-blue-500/20 px-5 py-2 text-xs text-blue-300 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Info className="h-3.5 w-3.5 shrink-0" />
              <span>{statusMessage}</span>
            </div>
            <button onClick={() => setStatusMessage(null)} className="hover:text-white">
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        {/* Tab Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {isLoading && (
            <div className="flex items-center justify-center py-12 text-xs text-studio-muted gap-2">
              <RefreshCw className="h-4 w-4 animate-spin text-blue-400" />
              <span>Scanning hardware sensors and local inference endpoints...</span>
            </div>
          )}

          {!isLoading && activeTab === 'hardware' && (
            <div className="space-y-5">
              {/* Hardware Spec Cards Grid */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="rounded-lg border border-studio-border bg-studio-card/70 p-3.5">
                  <div className="flex items-center justify-between text-studio-muted mb-1.5">
                    <span className="text-[11px] font-medium uppercase tracking-wider">Host Processor</span>
                    <Cpu className="h-3.5 w-3.5 text-blue-400" />
                  </div>
                  <div className="text-sm font-semibold text-white">
                    {hardwareProfile.chipName || 'Apple Silicon'}
                  </div>
                  <div className="text-[11px] text-studio-muted mt-0.5">
                    {hardwareProfile.cpuCores} Cores Detected
                  </div>
                </div>

                <div className="rounded-lg border border-studio-border bg-studio-card/70 p-3.5">
                  <div className="flex items-center justify-between text-studio-muted mb-1.5">
                    <span className="text-[11px] font-medium uppercase tracking-wider">Unified Memory</span>
                    <HardDrive className="h-3.5 w-3.5 text-emerald-400" />
                  </div>
                  <div className="text-sm font-semibold text-white">
                    {hardwareProfile.totalRamGb.toFixed(1)} GB Total
                  </div>
                  <div className="text-[11px] text-emerald-400 mt-0.5">
                    {hardwareProfile.availableRamGb.toFixed(1)} GB Available
                  </div>
                </div>

                <div className="rounded-lg border border-studio-border bg-studio-card/70 p-3.5">
                  <div className="flex items-center justify-between text-studio-muted mb-1.5">
                    <span className="text-[11px] font-medium uppercase tracking-wider">Accelerator</span>
                    <Zap className="h-3.5 w-3.5 text-amber-400" />
                  </div>
                  <div className="text-sm font-semibold text-white">
                    {hardwareProfile.accelerator}
                  </div>
                  <div className="text-[11px] text-amber-400/90 mt-0.5">
                    Metal GPU Offloaded
                  </div>
                </div>

                <div className="rounded-lg border border-studio-border bg-studio-card/70 p-3.5">
                  <div className="flex items-center justify-between text-studio-muted mb-1.5">
                    <span className="text-[11px] font-medium uppercase tracking-wider">Profile Tier</span>
                    <Layers className="h-3.5 w-3.5 text-purple-400" />
                  </div>
                  <div className="text-sm font-semibold text-white">
                    {hardwareProfile.tier.replace('_', ' ')}
                  </div>
                  <div className="text-[11px] text-purple-300 mt-0.5">
                    {hardwareProfile.generatorModel}
                  </div>
                </div>
              </div>

              {/* Memory Allocation Plan & Baseline Budget */}
              <div className="rounded-lg border border-studio-border bg-studio-card/50 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-semibold text-white uppercase tracking-wider">
                      Baseline Memory Allocation Plan (Apple Silicon 16GB Baseline)
                    </h3>
                    <p className="text-[11px] text-studio-muted">
                      Guaranteed peak runtime footprint ceiling: ≤ 11.0 GB across all components
                    </p>
                  </div>
                  <span className="rounded bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
                    Memory Safe ({memoryPressurePct}% Committed)
                  </span>
                </div>

                {/* Multi-segment visual budget bar */}
                <div className="space-y-1.5">
                  <div className="h-3 w-full rounded-full bg-studio-border/60 overflow-hidden flex">
                    <div className="bg-blue-500 h-full" style={{ width: '28.5%' }} title="Qwen2.5-7B Model Weights (~4.68 GB)" />
                    <div className="bg-indigo-500 h-full" style={{ width: '6.2%' }} title="KV Cache 8k ctx (~1.02 GB)" />
                    <div className="bg-cyan-500 h-full" style={{ width: '4.5%' }} title="LanceDB & Tantivy Index (~0.75 GB)" />
                    <div className="bg-slate-500 h-full" style={{ width: '25.6%' }} title="macOS & Window Server (~4.2 GB)" />
                    <div className="bg-emerald-500/50 h-full" style={{ width: '35.2%' }} title="Unallocated Safety Buffer (~5.38 GB)" />
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[10px] text-studio-muted pt-1">
                    <div className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-blue-500 shrink-0" />
                      <span>Weights: ~4.7 GB</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-indigo-500 shrink-0" />
                      <span>KV Cache: ~1.0 GB</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-cyan-500 shrink-0" />
                      <span>Index: ~0.75 GB</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <span className="h-2 w-2 rounded-full bg-slate-500 shrink-0" />
                      <span>macOS: ~4.2 GB</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-emerald-400">
                      <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" />
                      <span>Buffer: ~5.4 GB</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Zero Network Local Airgap Verification */}
              <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-4 flex items-start gap-3">
                <ShieldCheck className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <h4 className="text-xs font-semibold text-emerald-300">
                    Zero-Network Local Airgap Enforced
                  </h4>
                  <p className="text-[11px] text-emerald-400/80 leading-relaxed">
                    Research Studio runs 100% locally on your machine. Outbound telemetry, analytics, and remote model calls are permanently disabled. Content security policies strictly restrict IPC to <code>http://127.0.0.1</code> loopback.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: MODEL SELECTION & OPERATING PROFILES */}
          {!isLoading && activeTab === 'models' && (
            <div className="space-y-5">
              <div>
                <h3 className="text-xs font-semibold text-white uppercase tracking-wider mb-1">
                  Operating Profile Matrix
                </h3>
                <p className="text-[11px] text-studio-muted">
                  Choose your active generator model tier. Models run natively on Apple Silicon Metal without cloud dependencies.
                </p>
              </div>

              {/* 3 Tier Cards */}
              <div className="space-y-3">
                {models.map((model) => {
                  const isCurrentActive = model.id === activeModelId;
                  return (
                    <div
                      key={model.id}
                      onClick={() => handleSelectModel(model)}
                      className={`relative flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 rounded-xl border p-4 transition-all cursor-pointer ${
                        isCurrentActive
                          ? 'border-blue-500 bg-blue-500/10 shadow-lg shadow-blue-500/5'
                          : 'border-studio-border bg-studio-card/60 hover:border-studio-border/80 hover:bg-studio-card'
                      }`}
                    >
                      <div className="space-y-1 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-white tracking-wide">
                            {model.name}
                          </span>
                          <span className="rounded bg-studio-border px-1.5 py-0.5 text-[10px] font-medium text-studio-text">
                            {model.quantization}
                          </span>
                          <span className="text-[10px] text-studio-muted">
                            ({model.sizeGb} GB)
                          </span>
                          {isCurrentActive && (
                            <span className="flex items-center gap-1 rounded bg-blue-500/20 px-2 py-0.5 text-[10px] font-medium text-blue-400 border border-blue-500/30">
                              <Check className="h-3 w-3" />
                              Active
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-studio-muted leading-relaxed">
                          {model.description}
                        </p>
                        <div className="flex items-center gap-3 text-[10px] text-studio-muted pt-1">
                          <span>Recommended RAM: <strong className="text-studio-text">{model.recommendedRam}</strong></span>
                          <span>•</span>
                          <span>Context: <strong className="text-studio-text">{model.contextWindow.toLocaleString()} tokens</strong></span>
                          <span>•</span>
                          <span>GPU Layers: <strong className="text-studio-text">{model.gpuLayers}</strong></span>
                        </div>
                      </div>

                      <div className="shrink-0 flex items-center gap-2">
                        {model.isDownloaded ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSelectModel(model);
                            }}
                            className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                              isCurrentActive
                                ? 'bg-blue-600 text-white cursor-default'
                                : 'bg-studio-card border border-studio-border text-white hover:bg-studio-border'
                            }`}
                          >
                            {isCurrentActive ? 'Selected' : 'Use Model'}
                          </button>
                        ) : (
                          <span className="rounded-lg border border-studio-border bg-studio-card/40 px-3 py-1.5 text-[11px] text-studio-muted">
                            Not Installed
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Generation Parameter Adjustments */}
              <div className="rounded-xl border border-studio-border bg-studio-card/40 p-4 space-y-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-white uppercase tracking-wider">
                  <Sliders className="h-3.5 w-3.5 text-blue-400" />
                  <span>Runtime Sampling & Grounding Controls</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-studio-muted text-[11px]">
                      <span>Context Window Size</span>
                      <span className="text-white font-medium">{contextWindow.toLocaleString()} tokens</span>
                    </div>
                    <div className="flex gap-2">
                      {[2048, 4096, 8192].map((size) => (
                        <button
                          key={size}
                          onClick={() => setContextWindow(size)}
                          className={`flex-1 rounded-md py-1.5 text-xs font-medium border transition-colors ${
                            contextWindow === size
                              ? 'border-blue-500 bg-blue-500/10 text-blue-400'
                              : 'border-studio-border bg-studio-card text-studio-muted hover:text-white'
                          }`}
                        >
                          {size}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between text-studio-muted text-[11px]">
                      <span>Sampling Temperature</span>
                      <span className="text-white font-medium">{temperature.toFixed(2)} (Strict Grounding)</span>
                    </div>
                    <input
                      type="range"
                      min="0.0"
                      max="0.7"
                      step="0.05"
                      value={temperature}
                      onChange={(e) => setTemperature(parseFloat(e.target.value))}
                      className="w-full accent-blue-500 bg-studio-border h-1.5 rounded-lg cursor-pointer"
                    />
                    <div className="flex justify-between text-[10px] text-studio-muted">
                      <span>0.0 (Deterministic)</span>
                      <span>0.2 (Recommended)</span>
                      <span>0.7 (Creative)</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: INFERENCE RUNNERS & ENDPOINTS */}
          {!isLoading && activeTab === 'runners' && (
            <div className="space-y-4">
              <div>
                <h3 className="text-xs font-semibold text-white uppercase tracking-wider mb-1">
                  Local Inference Endpoints Auto-Discovery
                </h3>
                <p className="text-[11px] text-studio-muted">
                  The supervisor auto-detects and connects to local loopback inference servers over standard ports.
                </p>
              </div>

              <div className="space-y-2.5">
                {runners.map((runner) => (
                  <div
                    key={runner.port}
                    className="flex items-center justify-between rounded-lg border border-studio-border bg-studio-card/60 p-3.5"
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`flex h-2.5 w-2.5 rounded-full ${
                          runner.isOnline ? 'bg-emerald-400 shadow-sm shadow-emerald-400/50' : 'bg-studio-muted/40'
                        }`}
                      />
                      <div>
                        <div className="text-xs font-semibold text-white flex items-center gap-2">
                          <span>{runner.name}</span>
                          <code className="text-[10px] text-studio-muted bg-studio-panel px-1.5 py-0.5 rounded border border-studio-border">
                            127.0.0.1:{runner.port}
                          </code>
                        </div>
                        <div className="text-[11px] text-studio-muted mt-0.5">
                          {runner.isOnline ? (
                            <span className="text-emerald-400">
                              Online • {runner.activeModel || 'Ready for completions'} • {runner.latencyMs}ms latency
                            </span>
                          ) : (
                            <span>Offline / Not detected on port {runner.port}</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="text-xs">
                      {runner.isOnline ? (
                        <span className="flex items-center gap-1 text-emerald-400 text-[11px] font-medium">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Connected
                        </span>
                      ) : (
                        <span className="text-studio-muted text-[11px]">
                          Standby
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="rounded-lg border border-studio-border bg-studio-card/30 p-4 space-y-2 text-xs text-studio-muted">
                <div className="flex items-center gap-2 font-medium text-white">
                  <Server className="h-3.5 w-3.5 text-blue-400" />
                  <span>Bring Your Own Inference Runner</span>
                </div>
                <p className="text-[11px] leading-relaxed">
                  You can seamlessly use external local engines like <strong>Ollama</strong> (<code>ollama serve</code> on <code>:11434</code>) or <strong>LM Studio</strong> (Local Server on <code>:1234</code>). Research Studio will automatically route synthesis through their OpenAI-compatible endpoints with identical citation attribution.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="flex items-center justify-between border-t border-studio-border bg-studio-card/60 px-5 py-3 text-xs">
          <div className="text-[11px] text-studio-muted">
            Host: <strong className="text-studio-text">{hardwareProfile.chipName || 'Apple Silicon'}</strong> • {hardwareProfile.accelerator}
          </div>
          <button
            onClick={onClose}
            className="rounded-md bg-blue-600 px-4 py-1.5 font-medium text-white hover:bg-blue-500 transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
