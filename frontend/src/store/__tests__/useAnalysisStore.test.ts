import { beforeEach, describe, expect, it } from 'vitest';
import { createAnalysisSession, createCompareSession, useAnalysisStore } from '../useAnalysisStore';

describe('analysis workspace initialization', () => {
  beforeEach(() => {
    useAnalysisStore.getState().resetAnalysisSessions();
    useAnalysisStore.getState().resetCompareSessions();
  });
  it('creates a single analysis and comparison even when ensured twice', () => {
    const store = useAnalysisStore.getState();
    store.ensureAnalysisSession(); store.ensureAnalysisSession();
    store.ensureCompareSession(); store.ensureCompareSession();
    const state = useAnalysisStore.getState();
    expect(state.analysisSessions).toHaveLength(1);
    expect(state.compareSessions).toHaveLength(1);
    expect(state.activeAnalysisTabId).toBe(state.analysisSessions[0].id);
    expect(state.activeCompareTabId).toBe(state.compareSessions[0].id);
    expect(state.analysisSessions[0].dateStr).toMatch(/^\d{8}$/);
  });
  it('repairs active tabs without replacing existing results or files', () => {
    const analysis = { ...createAnalysisSession(), result: { analysis_revision: 'saved' } as any };
    const comparison = { ...createCompareSession(), latestFileName: 'saved.xlsx', compareJobId: 'saved-job' };
    useAnalysisStore.setState({ analysisSessions: [analysis], compareSessions: [comparison], activeAnalysisTabId: 'gone', activeCompareTabId: null });
    const store = useAnalysisStore.getState(); store.ensureAnalysisSession(); store.ensureCompareSession();
    const state = useAnalysisStore.getState();
    expect(state.analysisSessions[0]).toBe(analysis);
    expect(state.compareSessions[0]).toBe(comparison);
    expect(state.activeAnalysisTabId).toBe(analysis.id);
    expect(state.activeCompareTabId).toBe(comparison.id);
  });
});
