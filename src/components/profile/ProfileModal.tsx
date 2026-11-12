import React, { useState, useEffect, useRef } from 'react';
import {
  Cpu,
  ShieldCheck,
  HardDrive,
  Layers,
  Server,
  RefreshCw,
  X,
  CheckCircle2,
  Zap,
  Activity,
  Info,
  Download,
  Trash2,
  Search,
  SlidersHorizontal,
  Brain,
  BarChart3,
  ChevronDown,
  ChevronUp,
  TrendingUp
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
  const [activeTab, setActiveTab] = useState<'models' | 'hardware' | 'runners'>('models');
  const [models, setModels] = useState<ModelTierOption[]>([]);
  const [runners, setRunners] = useState<RunnerInfo[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [activeModelId, setActiveModelId] = useState<string>('qwen-2.5-7b');
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Model filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTierFilter, setSelectedTierFilter] = useState<'all' | 'Tier1_Lean' | 'Tier2_Standard' | 'Tier3_MaxReasoning'>('all');
  const [selectedArchFilter, setSelectedArchFilter] = useState<string>('all');
  const [expandedBenchmarks, setExpandedBenchmarks] = useState<Record<string, boolean>>({});

  const pollIntervalRef = useRef<number | null>(null);

  // Load models and runners when modal opens
  const refreshData = async () => {
    try {
      const [modelList, runnerList] = await Promise.all([
        api.listAvailableModels(),
        api.checkInferenceRunners(),
      ]);
      setModels(modelList);
      setRunners(runnerList);
      const active = modelList.find((m) => m.isActive);
      if (active) {
        setActiveModelId(active.id);
      }
    } catch (err) {
      console.error('Failed loading profile data:', err);
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    setIsLoading(true);
    refreshData().finally(() => setIsLoading(false));
  }, [isOpen]);

  // Poll for download progress if any model is currently downloading
  useEffect(() => {
    if (!isOpen) return;

    const checkDownloads = async () => {
      try {
        const progressMap = await api.getModelDownloadProgress();
        const activeIds = Object.keys(progressMap);

        if (activeIds.length > 0) {
          setModels((prev) =>
            prev.map((m) => {
              const status = progressMap[m.id];
              if (!status) return m;

              return {
                ...m,
                isDownloading: status.is_downloading,
                downloadProgressPct: status.progress_pct,
                isDownloaded: status.is_complete || m.isDownloaded,
              };
            })
          );
        }
      } catch (err) {
        console.warn('Progress poll error:', err);
      }
    };

    pollIntervalRef.current = window.setInterval(checkDownloads, 800);

    return () => {
      if (pollIntervalRef.current) {
        window.clearInterval(pollIntervalRef.current);
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage((cur) => (cur === msg ? null : cur));
    }, 3500);
  };

  const handleRefreshHardware = async () => {
    setIsRefreshing(true);
    try {
      await onRefreshProfile();
      await refreshData();
      showToast('Hardware profile and runner endpoints updated.');
    } catch {
      showToast('Diagnostics refresh failed.');
    } finally {
      setIsRefreshing(false);
    }
  };

  const handleSelectModel = async (model: ModelTierOption) => {
    if (!model.isDownloaded) {
      showToast(`Please install ${model.name} first.`);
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
      showToast(`Active neural model switched to ${model.name}.`);
    } catch (err) {
      showToast(`Failed switching model: ${err}`);
    }
  };

  const handleInstallModel = async (model: ModelTierOption) => {
    try {
      showToast(`Starting download for ${model.name} (${model.sizeGb} GB)...`);
      setModels((prev) =>
        prev.map((m) =>
          m.id === model.id ? { ...m, isDownloading: true, downloadProgressPct: 1 } : m
        )
      );
      await api.downloadModel(model.id);
    } catch (err) {
      showToast(`Download failed: ${err}`);
      setModels((prev) =>
        prev.map((m) => (m.id === model.id ? { ...m, isDownloading: false } : m))
      );
    }
  };

  const handleCancelDownload = async (modelId: string) => {
    try {
      await api.cancelModelDownload(modelId);
      setModels((prev) =>
        prev.map((m) =>
          m.id === modelId ? { ...m, isDownloading: false, downloadProgressPct: 0 } : m
        )
      );
      showToast('Download cancelled.');
    } catch (err) {
      showToast(`Failed to cancel: ${err}`);
    }
  };

  const handleDeleteModel = async (model: ModelTierOption) => {
    if (model.isActive) {
      showToast('Cannot delete the currently active model. Switch to another model first.');
      return;
    }
    try {
      await api.deleteModel(model.id);
      setModels((prev) =>
        prev.map((m) => (m.id === model.id ? { ...m, isDownloaded: false } : m))
      );
      showToast(`Deleted ${model.name} from disk.`);
    } catch (err) {
      showToast(`Failed to delete: ${err}`);
    }
  };

  // Filtered models
  const architectures = ['all', 'DeepSeek R1', 'Qwen 2.5', 'Llama 3', 'Mistral', 'Gemma 2'];
  const filteredModels = models.filter((m) => {
    const matchesSearch =
      m.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      m.architecture.toLowerCase().includes(searchQuery.toLowerCase()) ||
      m.description.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesTier = selectedTierFilter === 'all' || m.tier === selectedTierFilter;
    const matchesArch =
      selectedArchFilter === 'all' ||
      m.architecture.toLowerCase().includes(selectedArchFilter.toLowerCase());
    return matchesSearch && matchesTier && matchesArch;
  });

  const areAllExpanded =
    filteredModels.length > 0 && filteredModels.every((m) => expandedBenchmarks[m.id]);

  const toggleBenchmark = (modelId: string) => {
    setExpandedBenchmarks((prev) => ({
      ...prev,
      [modelId]: !prev[modelId],
    }));
  };

  const toggleAllBenchmarks = (expand: boolean) => {
    const next: Record<string, boolean> = {};
    filteredModels.forEach((m) => {
      next[m.id] = expand;
    });
    setExpandedBenchmarks(next);
  };

  const totalRam = hardwareProfile.totalRamGb || 16.0;
  const availRam = hardwareProfile.availableRamGb || 12.0;
  const usedRam = Math.max(0, totalRam - availRam);
  const memoryPressurePct = Math.round((usedRam / totalRam) * 100);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4 animate-in fade-in duration-150 select-none">
      {/* Fixed-dimension Modal Container: never resizes or jumps */}
      <div
        className="relative flex h-[650px] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-studio-border bg-studio-panel shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header - Fixed Height 56px */}
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-studio-border bg-studio-card/70 px-5">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-500/10 border border-blue-500/20 text-blue-400">
              <Brain className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-white tracking-wide">
                  Model & Hardware Matrix
                </h2>
                <span className="text-[10px] font-semibold text-emerald-400 border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.2 rounded">
                  Local Airgap
                </span>
                <span className="text-[10px] text-blue-300 bg-blue-500/10 border border-blue-500/20 px-2 py-0.2 rounded font-mono hidden md:inline">
                  Active: {activeModelId}
                </span>
              </div>
              <p className="text-[11px] text-studio-muted">
                Install local neural models, monitor hardware budgets, and inspect inference runners
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleRefreshHardware}
              disabled={isRefreshing}
              className="flex items-center gap-1.5 rounded-lg border border-studio-border bg-studio-card px-2.5 py-1 text-xs text-studio-text hover:bg-studio-border transition-colors disabled:opacity-50 cursor-pointer"
              title="Re-probe host hardware sensors"
            >
              <RefreshCw className={`h-3 w-3 ${isRefreshing ? 'animate-spin text-blue-400' : ''}`} />
              <span>{isRefreshing ? 'Probing...' : 'Re-probe'}</span>
            </button>
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-studio-muted hover:bg-studio-border hover:text-white transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Tab Strip - Fixed Height 42px */}
        <div className="flex h-[42px] shrink-0 border-b border-studio-border bg-studio-card/30 px-5 gap-6 text-xs">
          <button
            onClick={() => setActiveTab('models')}
            className={`flex items-center gap-2 font-medium border-b-2 transition-colors cursor-pointer ${
              activeTab === 'models'
                ? 'border-blue-400 text-blue-400'
                : 'border-transparent text-studio-muted hover:text-studio-text'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>Model Library ({models.filter((m) => m.isDownloaded).length}/{models.length} Ready)</span>
          </button>
          <button
            onClick={() => setActiveTab('hardware')}
            className={`flex items-center gap-2 font-medium border-b-2 transition-colors cursor-pointer ${
              activeTab === 'hardware'
                ? 'border-blue-400 text-blue-400'
                : 'border-transparent text-studio-muted hover:text-studio-text'
            }`}
          >
            <Activity className="h-3.5 w-3.5" />
            <span>Hardware Diagnostics ({hardwareProfile.chipName || 'Apple Silicon'})</span>
          </button>
          <button
            onClick={() => setActiveTab('runners')}
            className={`flex items-center gap-2 font-medium border-b-2 transition-colors cursor-pointer ${
              activeTab === 'runners'
                ? 'border-blue-400 text-blue-400'
                : 'border-transparent text-studio-muted hover:text-studio-text'
            }`}
          >
            <Server className="h-3.5 w-3.5" />
            <span>Inference Runners ({runners.filter((r) => r.isOnline).length} Active)</span>
          </button>
        </div>

        {/* Content Body - Fills exact remaining height, smooth scrolling */}
        <div className="flex-1 overflow-y-auto p-5">
          {isLoading ? (
            <div className="flex h-full items-center justify-center text-xs text-studio-muted gap-2">
              <RefreshCw className="h-4 w-4 animate-spin text-blue-400" />
              <span>Scanning models and local runtime endpoints...</span>
            </div>
          ) : activeTab === 'models' ? (
            <div className="space-y-4">
              {/* Filter and Search Bar */}
              <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between pb-1 border-b border-studio-border/50">
                <div className="flex items-center gap-1.5 overflow-x-auto text-xs pb-1 sm:pb-0">
                  <button
                    onClick={() => setSelectedTierFilter('all')}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      selectedTierFilter === 'all'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'bg-studio-card text-studio-muted hover:text-white hover:bg-studio-border'
                    }`}
                  >
                    All Tiers ({models.length})
                  </button>
                  <button
                    onClick={() => setSelectedTierFilter('Tier1_Lean')}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      selectedTierFilter === 'Tier1_Lean'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'bg-studio-card text-studio-muted hover:text-white hover:bg-studio-border'
                    }`}
                  >
                    Tier 1: Lean (&lt;12GB)
                  </button>
                  <button
                    onClick={() => setSelectedTierFilter('Tier2_Standard')}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      selectedTierFilter === 'Tier2_Standard'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'bg-studio-card text-studio-muted hover:text-white hover:bg-studio-border'
                    }`}
                  >
                    Tier 2: Standard (12-24GB)
                  </button>
                  <button
                    onClick={() => setSelectedTierFilter('Tier3_MaxReasoning')}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                      selectedTierFilter === 'Tier3_MaxReasoning'
                        ? 'bg-blue-600 text-white shadow-sm'
                        : 'bg-studio-card text-studio-muted hover:text-white hover:bg-studio-border'
                    }`}
                  >
                    Tier 3: Max (&gt;24GB)
                  </button>
                </div>

                <div className="relative w-full sm:w-60">
                  <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-studio-muted" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search DeepSeek, Qwen..."
                    className="w-full rounded-lg border border-studio-border bg-studio-bg pl-8 pr-3 py-1.5 text-xs text-white placeholder-studio-muted outline-none focus:border-blue-500 transition-colors"
                  />
                </div>
              </div>

              {/* Architecture Filter Pills and Benchmark Compare Toggle */}
              <div className="flex items-center justify-between gap-2 overflow-x-auto text-[11px] pb-1">
                <div className="flex items-center gap-1.5 overflow-x-auto">
                  <span className="text-studio-muted text-[10px] uppercase font-bold tracking-wider mr-1">Family:</span>
                  {architectures.map((arch) => (
                    <button
                      key={arch}
                      onClick={() => setSelectedArchFilter(arch)}
                      className={`rounded-md px-2 py-0.5 transition-colors cursor-pointer ${
                        selectedArchFilter === arch
                          ? 'bg-blue-600/30 text-blue-300 border border-blue-500/50 font-semibold'
                          : 'bg-studio-card/60 text-studio-muted hover:text-white border border-studio-border/50'
                      }`}
                    >
                      {arch === 'all' ? 'All Families' : arch}
                    </button>
                  ))}
                </div>

                <button
                  onClick={() => toggleAllBenchmarks(!areAllExpanded)}
                  className="flex items-center gap-1.5 shrink-0 rounded-md border border-studio-border/60 bg-studio-card/70 px-2.5 py-0.5 text-[11px] text-studio-muted hover:text-white hover:border-blue-500/40 transition-colors cursor-pointer"
                  title={areAllExpanded ? 'Collapse all model benchmark dropdowns' : 'Expand all model benchmark dropdowns'}
                >
                  <BarChart3 className="h-3 w-3 text-blue-400" />
                  <span>{areAllExpanded ? 'Collapse All Benchmarks' : 'Compare All Benchmarks'}</span>
                </button>
              </div>

              {/* Models List */}
              <div className="space-y-2.5">
                {filteredModels.map((model) => {
                  const isDeepSeek = model.architecture.includes('DeepSeek');
                  const isQwen = model.architecture.includes('Qwen');
                  const isLlama = model.architecture.includes('Llama');

                  return (
                    <div
                      key={model.id}
                      className={`group relative rounded-xl border p-3.5 transition-all ${
                        model.isActive
                          ? 'border-emerald-500/60 bg-emerald-950/15 shadow-sm'
                          : model.isDownloaded
                          ? 'border-blue-500/30 bg-studio-card/70 hover:border-blue-500/60'
                          : 'border-studio-border/60 bg-studio-card/40 hover:border-studio-border hover:bg-studio-card/70'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="flex-1 min-w-0">
                          {/* Top Tagline Row */}
                          <div className="flex items-center gap-2 flex-wrap mb-1">
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold tracking-wider uppercase border ${
                                isDeepSeek
                                  ? 'bg-purple-500/15 text-purple-300 border-purple-500/30'
                                  : isQwen
                                  ? 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                                  : isLlama
                                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                                  : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                              }`}
                            >
                              {model.architecture}
                            </span>
                            <span className="text-xs font-bold text-white truncate">
                              {model.name}
                            </span>
                            <span className="rounded bg-studio-bg/90 border border-studio-border px-1.5 py-0.2 text-[10px] text-studio-muted font-mono">
                              {model.quantization}
                            </span>
                            <span className="text-[10px] text-studio-muted">
                              {model.sizeGb} GB • {model.contextWindow / 1024}k Context
                            </span>
                          </div>

                          {/* Description */}
                          <p className="text-xs text-studio-muted leading-relaxed line-clamp-1">
                            {model.description}
                          </p>

                          {/* Download Progress Bar */}
                          {model.isDownloading && (
                            <div className="mt-2 space-y-1">
                              <div className="flex justify-between text-[10px] text-blue-300">
                                <span>Downloading weights to data/models/...</span>
                                <span>{Math.round(model.downloadProgressPct || 0)}%</span>
                              </div>
                              <div className="h-1.5 w-full overflow-hidden rounded-full bg-studio-bg">
                                <div
                                  className="h-full bg-blue-500 transition-all duration-300"
                                  style={{ width: `${model.downloadProgressPct || 0}%` }}
                                />
                              </div>
                            </div>
                          )}
                        </div>

                        {/* Action Buttons */}
                        <div className="flex items-center gap-2 shrink-0">
                          {model.isActive ? (
                            <div className="flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              <span>Active Engine</span>
                            </div>
                          ) : model.isDownloading ? (
                            <button
                              onClick={() => handleCancelDownload(model.id)}
                              className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/20 transition-colors cursor-pointer"
                            >
                              Cancel
                            </button>
                          ) : model.isDownloaded ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                onClick={() => handleSelectModel(model)}
                                className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 shadow-sm transition-all cursor-pointer"
                              >
                                <Zap className="h-3.5 w-3.5" />
                                <span>Activate</span>
                              </button>
                              <button
                                onClick={() => handleDeleteModel(model)}
                                className="rounded-lg border border-studio-border p-1.5 text-studio-muted hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-400 transition-colors cursor-pointer"
                                title="Delete model from disk"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => handleInstallModel(model)}
                              className="flex items-center gap-1.5 rounded-lg border border-studio-border bg-studio-card px-3 py-1.5 text-xs font-medium text-white hover:border-blue-500/50 hover:bg-studio-border transition-all cursor-pointer"
                            >
                              <Download className="h-3.5 w-3.5 text-blue-400" />
                              <span>Install ({model.sizeGb} GB)</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Benchmarks Dropdown Toggle & Mini Stats */}
                      {model.benchmarks && (
                        <div className="mt-2.5 pt-2 border-t border-studio-border/30">
                          <div className="flex items-center justify-between flex-wrap gap-2">
                            <button
                              onClick={() => toggleBenchmark(model.id)}
                              className="flex items-center gap-1.5 text-[11px] font-medium text-studio-muted hover:text-blue-300 transition-colors py-0.5 cursor-pointer group/btn"
                            >
                              <BarChart3 className="h-3.5 w-3.5 text-blue-400 group-hover/btn:scale-110 transition-transform" />
                              <span className="font-semibold text-studio-text group-hover/btn:text-blue-300">
                                {expandedBenchmarks[model.id] ? 'Hide Benchmarks' : 'Model Benchmarks & Metrics'}
                              </span>
                              {expandedBenchmarks[model.id] ? (
                                <ChevronUp className="h-3.5 w-3.5 text-blue-400" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5 text-studio-muted group-hover/btn:text-blue-300" />
                              )}
                            </button>

                            {/* Mini quick badges visible when collapsed */}
                            {!expandedBenchmarks[model.id] && (
                              <div className="flex items-center gap-2 text-[10px] text-studio-muted">
                                <span className="bg-studio-bg/90 border border-studio-border/60 px-2 py-0.5 rounded font-mono">
                                  MMLU: <strong className="text-white font-bold">{model.benchmarks.mmlu}%</strong>
                                </span>
                                <span className="bg-studio-bg/90 border border-studio-border/60 px-2 py-0.5 rounded font-mono">
                                  MATH: <strong className="text-purple-300 font-bold">{model.benchmarks.math}%</strong>
                                </span>
                                <span className="bg-studio-bg/90 border border-studio-border/60 px-2 py-0.5 rounded font-mono text-emerald-400 flex items-center gap-1">
                                  <Zap className="h-2.5 w-2.5" />
                                  ~{model.benchmarks.tokensPerSec} t/s
                                </span>
                              </div>
                            )}
                          </div>

                          {/* Expanded Benchmark Panel */}
                          {expandedBenchmarks[model.id] && (
                            <div className="mt-3 rounded-xl border border-studio-border/80 bg-studio-bg/95 p-3.5 space-y-3 shadow-inner">
                              {/* Highlight & Spec Banner */}
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-studio-border/40">
                                <div className="flex items-start sm:items-center gap-2">
                                  <TrendingUp className="h-4 w-4 text-blue-400 shrink-0 mt-0.5 sm:mt-0" />
                                  <span className="text-[11px] text-studio-text font-medium leading-relaxed">
                                    {model.benchmarks.strengths}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2 shrink-0 text-[10px] flex-wrap">
                                  <span className="rounded bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 font-semibold text-emerald-400 flex items-center gap-1">
                                    <Zap className="h-3 w-3" />
                                    ~{model.benchmarks.tokensPerSec} tok/s (Metal/GPU)
                                  </span>
                                  <span className="rounded bg-blue-500/10 border border-blue-500/30 px-2 py-0.5 font-semibold text-blue-300">
                                    {model.quantization} (Quant Loss &lt; 0.5%)
                                  </span>
                                </div>
                              </div>

                              {/* 5-Column Benchmark Metrics Grid */}
                              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
                                {/* Metric 1: MMLU */}
                                <div className="rounded-lg border border-studio-border/60 bg-studio-card/80 p-2.5 space-y-1.5">
                                  <div className="flex items-center justify-between text-[11px]">
                                    <span className="text-studio-muted font-medium">MMLU</span>
                                    <span className="font-bold text-white font-mono">{model.benchmarks.mmlu}%</span>
                                  </div>
                                  <div className="h-1.5 w-full rounded-full bg-studio-bg overflow-hidden">
                                    <div
                                      className="h-full bg-blue-500 rounded-full transition-all duration-500"
                                      style={{ width: `${Math.min(100, model.benchmarks.mmlu)}%` }}
                                    />
                                  </div>
                                  <span className="text-[9px] text-studio-muted block">General Knowledge</span>
                                </div>

                                {/* Metric 2: MATH */}
                                <div className="rounded-lg border border-studio-border/60 bg-studio-card/80 p-2.5 space-y-1.5">
                                  <div className="flex items-center justify-between text-[11px]">
                                    <span className="text-studio-muted font-medium">MATH</span>
                                    <span className="font-bold text-purple-300 font-mono">{model.benchmarks.math}%</span>
                                  </div>
                                  <div className="h-1.5 w-full rounded-full bg-studio-bg overflow-hidden">
                                    <div
                                      className="h-full bg-purple-500 rounded-full transition-all duration-500"
                                      style={{ width: `${Math.min(100, model.benchmarks.math)}%` }}
                                    />
                                  </div>
                                  <span className="text-[9px] text-studio-muted block">Competition Math</span>
                                </div>

                                {/* Metric 3: GSM8K */}
                                <div className="rounded-lg border border-studio-border/60 bg-studio-card/80 p-2.5 space-y-1.5">
                                  <div className="flex items-center justify-between text-[11px]">
                                    <span className="text-studio-muted font-medium">GSM8K</span>
                                    <span className="font-bold text-amber-300 font-mono">{model.benchmarks.gsm8k}%</span>
                                  </div>
                                  <div className="h-1.5 w-full rounded-full bg-studio-bg overflow-hidden">
                                    <div
                                      className="h-full bg-amber-500 rounded-full transition-all duration-500"
                                      style={{ width: `${Math.min(100, model.benchmarks.gsm8k)}%` }}
                                    />
                                  </div>
                                  <span className="text-[9px] text-studio-muted block">Word Problem Logic</span>
                                </div>

                                {/* Metric 4: HumanEval */}
                                <div className="rounded-lg border border-studio-border/60 bg-studio-card/80 p-2.5 space-y-1.5">
                                  <div className="flex items-center justify-between text-[11px]">
                                    <span className="text-studio-muted font-medium">HumanEval</span>
                                    <span className="font-bold text-emerald-300 font-mono">{model.benchmarks.humaneval}%</span>
                                  </div>
                                  <div className="h-1.5 w-full rounded-full bg-studio-bg overflow-hidden">
                                    <div
                                      className="h-full bg-emerald-500 rounded-full transition-all duration-500"
                                      style={{ width: `${Math.min(100, model.benchmarks.humaneval)}%` }}
                                    />
                                  </div>
                                  <span className="text-[9px] text-studio-muted block">Code & Syntax Logic</span>
                                </div>

                                {/* Metric 5: GPQA */}
                                <div className="rounded-lg border border-studio-border/60 bg-studio-card/80 p-2.5 space-y-1.5 col-span-2 sm:col-span-1">
                                  <div className="flex items-center justify-between text-[11px]">
                                    <span className="text-studio-muted font-medium">GPQA</span>
                                    <span className="font-bold text-rose-300 font-mono">{model.benchmarks.gpqa}%</span>
                                  </div>
                                  <div className="h-1.5 w-full rounded-full bg-studio-bg overflow-hidden">
                                    <div
                                      className="h-full bg-rose-500 rounded-full transition-all duration-500"
                                      style={{ width: `${Math.min(100, model.benchmarks.gpqa)}%` }}
                                    />
                                  </div>
                                  <span className="text-[9px] text-studio-muted block">Graduate Science QA</span>
                                </div>
                              </div>

                              {/* Execution Budget & Compatibility Strip */}
                              <div className="flex items-center justify-between text-[10px] text-studio-muted pt-1">
                                <div className="flex items-center gap-3">
                                  <span>
                                    RAM Requirement: <strong className="text-studio-text">{model.recommendedRam}</strong>
                                  </span>
                                  <span>
                                    Context Buffer: <strong className="text-studio-text">{(model.contextWindow / 1024).toFixed(0)}k Tokens</strong>
                                  </span>
                                  <span>
                                    GPU Offload: <strong className="text-studio-text">{model.gpuLayers} Layers</strong>
                                  </span>
                                </div>
                                <span className="text-blue-400 font-medium">
                                  Airgapped Local Inference
                                </span>
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : activeTab === 'hardware' ? (
            <div className="space-y-5">
              {/* Clean Hardware Metrics 4-Grid */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="rounded-xl border border-studio-border bg-studio-card/70 p-3.5">
                  <div className="flex items-center justify-between text-studio-muted mb-1">
                    <span className="text-[11px] font-medium uppercase tracking-wider">Host Processor</span>
                    <Cpu className="h-3.5 w-3.5 text-blue-400" />
                  </div>
                  <div className="text-sm font-bold text-white truncate">
                    {hardwareProfile.chipName || 'Apple Silicon'}
                  </div>
                  <div className="text-[11px] text-studio-muted mt-0.5">
                    {hardwareProfile.cpuCores} Physical Cores
                  </div>
                </div>

                <div className="rounded-xl border border-studio-border bg-studio-card/70 p-3.5">
                  <div className="flex items-center justify-between text-studio-muted mb-1">
                    <span className="text-[11px] font-medium uppercase tracking-wider">Unified Memory</span>
                    <HardDrive className="h-3.5 w-3.5 text-emerald-400" />
                  </div>
                  <div className="text-sm font-bold text-white">
                    {totalRam.toFixed(1)} GB
                  </div>
                  <div className="text-[11px] text-emerald-400 mt-0.5">
                    {availRam.toFixed(1)} GB Available
                  </div>
                </div>

                <div className="rounded-xl border border-studio-border bg-studio-card/70 p-3.5">
                  <div className="flex items-center justify-between text-studio-muted mb-1">
                    <span className="text-[11px] font-medium uppercase tracking-wider">Accelerator</span>
                    <Zap className="h-3.5 w-3.5 text-amber-400" />
                  </div>
                  <div className="text-sm font-bold text-white">
                    {hardwareProfile.accelerator}
                  </div>
                  <div className="text-[11px] text-studio-muted mt-0.5">
                    Zero-Copy Unified Metal
                  </div>
                </div>

                <div className="rounded-xl border border-studio-border bg-studio-card/70 p-3.5">
                  <div className="flex items-center justify-between text-studio-muted mb-1">
                    <span className="text-[11px] font-medium uppercase tracking-wider">Allocation Tier</span>
                    <Activity className="h-3.5 w-3.5 text-purple-400" />
                  </div>
                  <div className="text-sm font-bold text-white">
                    {hardwareProfile.tier.replace('_', ' ')}
                  </div>
                  <div className="text-[11px] text-studio-muted mt-0.5">
                    Context: {hardwareProfile.contextWindow} tokens
                  </div>
                </div>
              </div>

              {/* Memory Allocation Visualizer */}
              <div className="rounded-xl border border-studio-border bg-studio-card/50 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-studio-muted flex items-center gap-2">
                    <SlidersHorizontal className="h-3.5 w-3.5 text-blue-400" />
                    <span>Active Unified Memory Envelope (Apple Silicon M-Series)</span>
                  </h3>
                  <span className="text-xs text-studio-muted font-mono">
                    {usedRam.toFixed(1)} GB / {totalRam.toFixed(1)} GB ({memoryPressurePct}%)
                  </span>
                </div>

                <div className="h-3 w-full overflow-hidden rounded-full bg-studio-bg flex">
                  <div style={{ width: '12.5%' }} className="h-full bg-slate-500" title="OS Base (2.0 GB)" />
                  <div style={{ width: '9.4%' }} className="h-full bg-amber-500" title="LanceDB & Tantivy Index (1.5 GB)" />
                  <div style={{ width: '29.3%' }} className="h-full bg-blue-500" title="Active Model Weights (~4.7 GB)" />
                  <div style={{ width: '48.8%' }} className="h-full bg-emerald-500/20" title="Free Headroom (7.8 GB)" />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px]">
                  <div className="flex items-center gap-1.5 text-slate-300">
                    <span className="h-2 w-2 rounded-full bg-slate-500 shrink-0" />
                    <span>OS & Runtime: 2.0 GB</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-amber-300">
                    <span className="h-2 w-2 rounded-full bg-amber-500 shrink-0" />
                    <span>LanceDB & Tantivy: 1.5 GB</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-blue-300">
                    <span className="h-2 w-2 rounded-full bg-blue-500 shrink-0" />
                    <span>Neural Model: ~4.7 GB</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-emerald-300">
                    <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" />
                    <span>Free Headroom: ~7.8 GB</span>
                  </div>
                </div>
              </div>

              {/* Zero-Network Security Notice */}
              <div className="flex items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-950/15 p-3.5 text-xs">
                <ShieldCheck className="h-5 w-5 text-emerald-400 shrink-0" />
                <p className="text-emerald-300/90 leading-relaxed">
                  <strong>Zero-Network Local Airgap Enforced:</strong> Alexandria executes 100% locally on your device. IPC is strictly restricted to local loopback (<code>127.0.0.1</code>). No user data, documents, or queries are ever sent to remote cloud servers.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-xs text-studio-muted">
                Alexandria auto-probes standard loopback endpoints for active inference runners on launch:
              </p>

              <div className="space-y-2.5">
                {runners.map((runner) => (
                  <div
                    key={runner.name}
                    className="flex items-center justify-between rounded-xl border border-studio-border bg-studio-card/60 p-3.5"
                  >
                    <div className="flex items-center gap-3">
                      <div
                        className={`h-2.5 w-2.5 rounded-full ${
                          runner.isOnline ? 'bg-emerald-400 shadow-sm shadow-emerald-400/50' : 'bg-slate-600'
                        }`}
                      />
                      <div>
                        <div className="text-xs font-bold text-white flex items-center gap-2">
                          <span>{runner.name}</span>
                          <span className="rounded bg-studio-bg border border-studio-border px-1.5 py-0.2 text-[10px] font-mono text-studio-muted">
                            Port :{runner.port}
                          </span>
                        </div>
                        <div className="text-[11px] text-studio-muted mt-0.5">
                          {runner.isOnline
                            ? runner.activeModel || 'Ready for OpenAI-compatible completions'
                            : 'Offline / Port not active'}
                        </div>
                      </div>
                    </div>

                    <div className="text-right">
                      <span
                        className={`inline-block rounded px-2 py-0.5 text-[10px] font-semibold ${
                          runner.isOnline
                            ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                            : 'bg-studio-border text-studio-muted'
                        }`}
                      >
                        {runner.isOnline ? `${runner.latencyMs || 1} ms` : 'Standby'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-blue-500/20 bg-blue-950/15 p-3.5 text-xs text-blue-300/90 leading-relaxed">
                <strong>Bring Your Own Runner:</strong> You can also start external runners like <code>ollama serve</code> (:11434) or LM Studio (:1234). Alexandria will automatically detect and route synthesis with full citation attribution.
              </div>
            </div>
          )}
        </div>

        {/* Floating Toast Notification (Zero layout shifting!) */}
        {toastMessage && (
          <div className="absolute bottom-4 right-4 z-20 flex items-center gap-2 rounded-xl border border-blue-500/40 bg-studio-panel/95 px-4 py-2.5 text-xs text-blue-200 shadow-xl backdrop-blur-md animate-in fade-in slide-in-from-bottom-2 duration-150">
            <Info className="h-3.5 w-3.5 text-blue-400 shrink-0" />
            <span>{toastMessage}</span>
          </div>
        )}
      </div>
    </div>
  );
};
