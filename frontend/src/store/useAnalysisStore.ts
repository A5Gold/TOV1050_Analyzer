import { create } from 'zustand';
import { AnalysisMode, AnalysisResponse, BackgroundJob, ExceptionRecord } from '../types/api';

// --- Session Types ---

export type ChartMetric = 'height' | 'stagger' | 'wear';
export type ChartLevel = 'L1' | 'L2' | 'L3';
export interface ChartPreferences {
  showThresholds: boolean;
  thresholds: Record<ChartMetric, Record<ChartLevel, boolean>>;
}
export const DEFAULT_CHART_PREFERENCES: ChartPreferences = {
  showThresholds: true,
  thresholds: {
    height: { L1: true, L2: true, L3: true },
    stagger: { L1: true, L2: true, L3: true },
    wear: { L1: true, L2: true, L3: true },
  },
};

export interface AnalysisSession {
  id: string; // UUID
  label: string; // e.g., "20260115_AEL_UT_HUH_TAP.csv"
  
  // Config State
  filePath: string;
  line: string;
  section: string;
  track: string;
  dateStr: string;
  analysisMode?: AnalysisMode;
  reportReview?: boolean;
  reportUpload?: { processed: number; total?: number };
  configCollapsed?: boolean;
  
  // Optional fields for custom file naming
  taskNo?: string;
  stationStart?: string;
  stationEnd?: string;
  
  // Analysis Result
  result: AnalysisResponse | null; // The heavy analysis result
  loading: boolean;
  error: string | null;
  analysisJob?: BackgroundJob | null;
  exportJob?: BackgroundJob | null;
  exporting?: boolean;
  exportMode?: 'raw' | 'chainage_mean' | 'chainage_median' | 'monthly_chainage_median';
  downloadStatus?: 'downloading' | 'downloaded' | 'failed' | null;
  
  // View State
  viewMode: 'graph' | 'table';
  selectedExceptionId: string | null;
}

export interface CompareSession {
  id: string; // UUID
  label: string; // e.g., "Comparison 1"
  
  // Files
  latestFile: File | null; // Slot 1 (Mandatory)
  closestPreviousFile: File | null; // Slot 2 (Mandatory)
  olderPreviousFiles: File[]; // Slot 3 (Optional)
  
  // Legacy session compatibility only; comparison outputs use source report metadata.
  taskNo?: string;
  stationStart?: string;
  stationEnd?: string;
  
  // Result
  repeatedData: ExceptionRecord[]; // The comparison result
  latestFileName: string;
  chartData?: (Record<string, (number | null)[]> | null)[];
  compareJobId?: string;
  comparePendingJobId?: string;
  comparePendingFiles?: File[];
  compareRunId?: string;
  compareProgress?: string;
  compareCycleCount?: number;
  compareChainOrder?: string[];
  resultMetadata?: Record<string, string>;
  loading: boolean;
  error: string | null;
  
  // Review state belongs to the result that produced the rows and proposal versions.
  pendingChanges?: Map<string, Record<string, any>>;
  selectedRowIds?: Set<string>;
  pendingReviewProposals?: Array<Record<string, any>>;
  approvedReviewProposals?: Array<Record<string, any>>;
  check1YearSummary?: Record<string, number>;
  checking1Year?: boolean;
  columnVisibilityModel?: Record<string, boolean>;
  freezeThrough?: string;

  // View State
  tabIndex: number; // For internal "Summary" vs "Previous" tabs
}

interface AnalysisStoreState {
  ensureAnalysisSession: () => void;
  ensureCompareSession: () => void;
  // --- Exception Generator State ---
  analysisSessions: AnalysisSession[];
  activeAnalysisTabId: string | null;
  chartPreferences: Record<string, ChartPreferences>;

  // --- History Compare State ---
  compareSessions: CompareSession[];
  activeCompareTabId: string | null;

  // --- Actions ---
  
  // Analysis Actions
  addAnalysisSession: (session: AnalysisSession) => void;
  removeAnalysisSession: (id: string) => void;
  updateAnalysisSession: (id: string, updates: Partial<AnalysisSession>) => void;
  setActiveAnalysisTab: (id: string | null) => void;
  resetAnalysisSessions: () => void;
  updateChartPreferences: (id: string, update: (previous: ChartPreferences) => ChartPreferences) => void;

  // Compare Actions
  addCompareSession: (session: CompareSession) => void;
  removeCompareSession: (id: string) => void;
  updateCompareSession: (id: string, updates: Partial<CompareSession>) => void;
  setActiveCompareTab: (id: string | null) => void;
  resetCompareSessions: () => void;
}

export const createAnalysisSession = (label = 'Analysis 1'): AnalysisSession => {
  const today = new Date();
  return {
    id: crypto.randomUUID(), label, filePath: '', line: 'AEL', section: 'Mainline', track: 'UT',
    dateStr: [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join(''), result: null,
    loading: false, error: null, viewMode: 'graph', selectedExceptionId: null,
  };
};

export const createCompareSession = (label = 'Comparison 1'): CompareSession => ({
  id: crypto.randomUUID(), label, latestFile: null, closestPreviousFile: null, olderPreviousFiles: [],
  repeatedData: [], latestFileName: '', loading: false, error: null, tabIndex: 0,
});

export const useAnalysisStore = create<AnalysisStoreState>((set, get) => ({
  ensureAnalysisSession: () => {
    const { analysisSessions, activeAnalysisTabId } = get();
    if (!analysisSessions.length) {
      const session = createAnalysisSession();
      set({ analysisSessions: [session], activeAnalysisTabId: session.id });
    } else if (!analysisSessions.some(session => session.id === activeAnalysisTabId)) {
      set({ activeAnalysisTabId: analysisSessions[0].id });
    }
  },
  ensureCompareSession: () => {
    const { compareSessions, activeCompareTabId } = get();
    if (!compareSessions.length) {
      const session = createCompareSession();
      set({ compareSessions: [session], activeCompareTabId: session.id });
    } else if (!compareSessions.some(session => session.id === activeCompareTabId)) {
      set({ activeCompareTabId: compareSessions[0].id });
    }
  },
  // Initial State
  analysisSessions: [],
  activeAnalysisTabId: null,
  chartPreferences: {},
  compareSessions: [],
  activeCompareTabId: null,

  // --- Analysis Actions ---
  addAnalysisSession: (session) => set((state) => ({
    analysisSessions: [...state.analysisSessions, session],
    activeAnalysisTabId: session.id
  })),

  removeAnalysisSession: (id) => set((state) => {
    const newSessions = state.analysisSessions.filter(s => s.id !== id);
    let newActiveId = state.activeAnalysisTabId;
    
    if (state.activeAnalysisTabId === id) {
      newActiveId = newSessions.length > 0 ? newSessions[newSessions.length - 1].id : null;
    }
    
    return {
      analysisSessions: newSessions,
      activeAnalysisTabId: newActiveId,
      chartPreferences: Object.fromEntries(Object.entries(state.chartPreferences).filter(([key]) => key !== id)),
    };
  }),

  updateAnalysisSession: (id, updates) => set((state) => ({
    analysisSessions: state.analysisSessions.map(s => 
      s.id === id ? { ...s, ...updates } : s
    )
  })),

  setActiveAnalysisTab: (id) => set({ activeAnalysisTabId: id }),

  resetAnalysisSessions: () => set({ 
    analysisSessions: [], 
    activeAnalysisTabId: null,
    chartPreferences: {},
  }),

  updateChartPreferences: (id, update) => set(state => ({ chartPreferences: {
    ...state.chartPreferences,
    [id]: update(state.chartPreferences[id] ?? DEFAULT_CHART_PREFERENCES),
  } })),

  // --- Compare Actions ---
  addCompareSession: (session) => set((state) => ({
    compareSessions: [...state.compareSessions, session],
    activeCompareTabId: session.id
  })),

  removeCompareSession: (id) => set((state) => {
    const newSessions = state.compareSessions.filter(s => s.id !== id);
    let newActiveId = state.activeCompareTabId;

    if (state.activeCompareTabId === id) {
      newActiveId = newSessions.length > 0 ? newSessions[newSessions.length - 1].id : null;
    }

    return {
      compareSessions: newSessions,
      activeCompareTabId: newActiveId
    };
  }),

  updateCompareSession: (id, updates) => set((state) => ({
    compareSessions: state.compareSessions.map(s => 
      s.id === id ? { ...s, ...updates } : s
    )
  })),

  setActiveCompareTab: (id) => set({ activeCompareTabId: id }),

  resetCompareSessions: () => set({ 
    compareSessions: [], 
    activeCompareTabId: null 
  }),
}));
