import { apiErrorMessage } from '../api/errorMessage';
import { canonicalBranch, normalizeReportIdentity, normalizeDirection } from '../config/lineCatalog';
import React, { useEffect, useMemo, useState } from 'react';
import { 
  Box, Typography, Button, Paper, 
  CircularProgress, Alert, Stack, List, ListItem, ListItemText,
  IconButton, Tabs, Tab, Tooltip,
  Divider, Snackbar, Chip
} from '@mui/material';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import CompareArrowsIcon from '@mui/icons-material/CompareArrows';
import DeleteIcon from '@mui/icons-material/Delete';
import DownloadIcon from '@mui/icons-material/Download';
import SaveIcon from '@mui/icons-material/Save';
import CloseIcon from '@mui/icons-material/Close';
import AddIcon from '@mui/icons-material/Add';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import KeyboardArrowLeftIcon from '@mui/icons-material/KeyboardArrowLeft';
import KeyboardArrowRightIcon from '@mui/icons-material/KeyboardArrowRight';
import TableChartIcon from '@mui/icons-material/TableChart';
import ShowChartIcon from '@mui/icons-material/ShowChart';
import HistoryIcon from '@mui/icons-material/History';
import EditIcon from '@mui/icons-material/Edit';
import UndoIcon from '@mui/icons-material/Undo';

import apiClient from '../api/client';
import { ExceptionRecord } from '../types/api';
import { useAnalysisStore, createCompareSession } from '../store/useAnalysisStore';
import { useDatabaseStore } from '../store/useDatabaseStore';
import ComparisonDataGrid, { ComparisonRow } from '../components/HistoryCompare/ComparisonDataGrid';
import {
  effectiveComparisonAction, KEEP_MONITORING_ACTION, shouldKeepMonitoring,
} from '../components/HistoryCompare/comparisonAction';
import ComparisonFilterPanel from '../components/HistoryCompare/ComparisonFilterPanel';
import ComparisonChart from '../components/HistoryCompare/ComparisonChart';
import AlgorithmTutorialDialog from '../components/HistoryCompare/AlgorithmTutorialDialog';
import SaveToDBDialog, { SaveOptions } from '../components/HistoryCompare/SaveToDBDialog';
import Check1YearDialog, { CheckOptions } from '../components/HistoryCompare/Check1YearDialog';
import BatchEditDialog, { BatchEditValues } from '../components/HistoryCompare/BatchEditDialog';
// M5: Field normalization utility for consistent snake_case field names
import { normalizeRecord, getFieldValue } from '../utils/fieldNormalizer';
import { fillDataRegionSx, scrollablePageSx } from '../utils/pageLayout';
import TaskLoadingState from '../components/TaskLoadingState';
import AnalysisWorkspaceSkeleton from '../components/AnalysisWorkspaceSkeleton';

// --- Helpers ---

const generateId = () => Date.now().toString(36) + Math.random().toString(36).substr(2);

const EMPTY_CHANGES = new Map<string, Partial<ComparisonRow>>();
const EMPTY_SELECTION = new Set<string>();

const HistoryCompareView = () => {
  const {
    compareSessions,
    activeCompareTabId,
    addCompareSession,
    removeCompareSession,
    updateCompareSession,
    setActiveCompareTab,
    resetCompareSessions, ensureCompareSession
  } = useAnalysisStore();

  const { saveRepeatedRecords, isSaving, check1YearRecords } = useDatabaseStore();

  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [selectedRow, setSelectedRow] = useState<ComparisonRow | null>(null);
  const [configOpen, setConfigOpen] = useState(true);
  const [latestDragActive, setLatestDragActive] = useState(false);
  const [closestDragActive, setClosestDragActive] = useState(false);
  const [olderDragActive, setOlderDragActive] = useState(false);
  const [resultTabIndex, setResultTabIndex] = useState(0); // 0: Table, 1: Chart
  const [chartViewport, setChartViewport] = useState<{ rowId: string; from: number; to: number } | null>(null);
  const [toast, setToast] = useState<{ open: boolean; message: string; severity: 'info' | 'success' | 'error' }>({ open: false, message: '', severity: 'info' });
  const [isExporting, setIsExporting] = useState(false);
  
  // Feature-001: Dialog state for Save to DB and Check 1 Year
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [check1YearDialogOpen, setCheck1YearDialogOpen] = useState(false);

  const [batchEditDialogOpen, setBatchEditDialogOpen] = useState(false);

  // Phase 12 Issue 2: Filtered comparison data (client-side)
  const [filteredComparisonData, setFilteredComparisonData] = useState<ComparisonRow[] | null>(null);

  const handleCloseToast = () => setToast({ ...toast, open: false });

  const handleAddTab = () => {
    addCompareSession(createCompareSession(`Comparison ${compareSessions.length + 1}`));
    setConfigOpen(true);
  };

  const handleCloseTab = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    removeCompareSession(id);
  };

  const handleResetAll = () => {
    if (window.confirm("Clear all comparison sessions?")) {
        resetCompareSessions();
        setConfigOpen(true);
    }
  };

  // --- Active Session Logic ---
  useEffect(() => { if (!compareSessions.length) setConfigOpen(true); ensureCompareSession(); }, [compareSessions.length, activeCompareTabId, ensureCompareSession]);
  const activeSession = compareSessions.find(s => s.id === activeCompareTabId);
  const pendingChanges = activeSession?.pendingChanges ?? EMPTY_CHANGES;
  const selectedRowIds = activeSession?.selectedRowIds ?? EMPTY_SELECTION;
  const pendingReviewProposals = activeSession?.pendingReviewProposals ?? [];
  const approvedReviewProposals = activeSession?.approvedReviewProposals ?? [];
  const isChecking1Year = Boolean(activeSession?.checking1Year);
  const tableMetadata = useMemo(() => {
    const file = parseMetadataFromFileName(activeSession?.latestFileName ?? '');
    const result = activeSession?.resultMetadata ?? {};
    return {
      line: result.line || file.line,
      track: result.track || file.track,
      section: result.section || file.section,
      task_no: result.task_no || file.task_no,
      station_start: result.station_start || file.station_start,
      station_end: result.station_end || file.station_end,
      task_run_date: result.task_run_date || result.date_str || file.task_run_date,
    };
  }, [activeSession?.latestFileName, activeSession?.resultMetadata, activeSession?.repeatedData]);
  const filterRows = useMemo(() => (activeSession?.repeatedData ?? []).map(row => {
    const id = getFieldValue(row, 'exception_id', row.id);
    return {
      ...row,
      track: getFieldValue(row, 'track', '') || tableMetadata.track || undefined,
      task_no: getFieldValue(row, 'task_no', '') || tableMetadata.task_no || undefined,
      action: effectiveComparisonAction(row, pendingChanges.get(id)),
    };
  }), [activeSession?.repeatedData, pendingChanges, tableMetadata]);
  const hasComparisonResult = Boolean(activeSession?.latestFileName || activeSession?.compareJobId || activeSession?.repeatedData.length);
  const idleWorkspace = !hasComparisonResult && !activeSession?.loading && !activeSession?.comparePendingJobId;
  useEffect(() => {
    setSelectedRow(null);
    setFilteredComparisonData(null);
  }, [activeCompareTabId]);

  useEffect(() => {
    if (!activeSession?.compareJobId || !selectedRow || resultTabIndex !== 1) return;
    const session = activeSession;
    const controller = new AbortController();
    const center = (selectedRow.FromM + selectedRow.ToM) / 2;
    const span = Math.max(100, (selectedRow.length || 10) + 100);
    const count = session.compareCycleCount || 2 + session.olderPreviousFiles.length;
    const viewport = chartViewport?.rowId === selectedRow.id ? chartViewport : null;
    Promise.all(Array.from({ length: count }, (_, cycle) =>
      apiClient.get('/analyze/compare/jobs/' + session.compareJobId + '/chart', {
        params: { client_session_id: session.id, cycle, max_points: 5000,
                  from_m: viewport?.from ?? center - span / 2, to_m: viewport?.to ?? center + span / 2,
                  preserve_m: ['FromM', 'ToM', 'maxLocation'].map(key =>
                    (selectedRow as any)[cycle ? 'Previous ' + cycle + '_' + key : key]).filter(Number.isFinite) },
        paramsSerializer: { indexes: null },
        signal: controller.signal,
      }).then(response => response.data.chart_data)
    )).then(chartData => {
      if (!controller.signal.aborted) updateCompareSession(session.id, { chartData });
    }).catch(error => {
      if (!controller.signal.aborted) updateCompareSession(session.id, { error: apiErrorMessage(error, 'Unable to load comparison chart.') });
    });
    return () => controller.abort();
  }, [activeSession?.compareJobId, selectedRow, resultTabIndex, chartViewport]);

  // Handle Row Updates (Editing)
  // Phase 11 Issue 4: Queue changes in pendingChanges instead of immediate store update
  const handleRowUpdate = (newRow: ComparisonRow) => {
      if (!activeSession) return;

      // Find the original row to compute diff
      const originalRow = activeSession.repeatedData.find(r => getFieldValue(r, 'exception_id', r.id) === newRow.id);
      if (!originalRow) return;

      // Compute changed fields only (immutable pattern)
      const existingChanges = pendingChanges.get(newRow.id) || {};
      const mergedChanges: Partial<ComparisonRow> = { ...existingChanges };

      // Check editable workflow fields for changes
      const editableFields = [
        'action', 'check_date', 'checked_by', 'check_result',
        'verify_deadline', 'verify_date', 'verified_by', 'verify_result',
        'adjust_deadline', 'adjust_date', 'adjusted_by', 'adjust_result',
        'remarks',
      ] as const;

      editableFields.forEach((field) => {
        const originalValue = field === 'action' ? effectiveComparisonAction(originalRow) : (originalRow as any)[field];
        if (newRow[field] !== originalValue) {
          mergedChanges[field] = newRow[field];
        } else {
          delete mergedChanges[field];
        }
      });

      const updatedMap = new Map(pendingChanges);
      if (Object.keys(mergedChanges).length > 0) {
        updatedMap.set(newRow.id, mergedChanges);
      } else {
        updatedMap.delete(newRow.id);
      }
      updateCompareSession(activeSession.id, { pendingChanges: updatedMap });
  };

  const handleRowClick = (row: ComparisonRow) => {
      setSelectedRow(row);
      // Issue 7: Only highlight, do not switch tab
  };

  const handleViewChart = (row: ComparisonRow) => {
      setSelectedRow(row);
      setResultTabIndex(1);
  };

  // File Handlers
  const handleLatestFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
      if (!activeSession) return;
      if (e.target.files && e.target.files.length > 0) {
          updateCompareSession(activeSession.id, { latestFile: e.target.files[0] });
      }
  };

  const handleClosestFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
      if (!activeSession) return;
      if (e.target.files && e.target.files.length > 0) {
          updateCompareSession(activeSession.id, { closestPreviousFile: e.target.files[0] });
      }
  };

  const clearLatestFile = () => {
      if (!activeSession) return;
      updateCompareSession(activeSession.id, { latestFile: null });
  };

  const clearClosestFile = () => {
      if (!activeSession) return;
      updateCompareSession(activeSession.id, { closestPreviousFile: null });
  };

  const handleOlderFilesSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
      if (!activeSession) return;
      if (e.target.files && e.target.files.length > 0) {
          const newFiles = Array.from(e.target.files);
          updateCompareSession(activeSession.id, { 
              olderPreviousFiles: [...activeSession.olderPreviousFiles, ...newFiles] 
          });
      }
      e.target.value = ''; // Reset
  };

  const removeOlderFile = (index: number) => {
      if (!activeSession) return;
      const newFiles = [...activeSession.olderPreviousFiles];
      newFiles.splice(index, 1);
      updateCompareSession(activeSession.id, { olderPreviousFiles: newFiles });
  };

  const makeDragHandlers = (
    setActive: (v: boolean) => void,
    onDrop: (file: File) => void,
    multi = false
  ) => ({
    onDragOver: (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); setActive(true); },
    onDragLeave: (e: React.DragEvent) => { e.preventDefault(); e.stopPropagation(); setActive(false); },
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setActive(false);
      if (!activeSession) return;
      const files = Array.from(e.dataTransfer.files);
      if (files.length === 0) return;
      if (multi) {
        files.forEach(f => onDrop(f));
      } else {
        onDrop(files[0]);
      }
    },
  });

  const latestDragHandlers = makeDragHandlers(
    setLatestDragActive,
    (file) => { if (activeSession) updateCompareSession(activeSession.id, { latestFile: file }); }
  );

  const closestDragHandlers = makeDragHandlers(
    setClosestDragActive,
    (file) => { if (activeSession) updateCompareSession(activeSession.id, { closestPreviousFile: file }); }
  );

  const olderDragHandlers = makeDragHandlers(
    setOlderDragActive,
    (file) => {
      if (activeSession) {
        updateCompareSession(activeSession.id, {
          olderPreviousFiles: [...activeSession.olderPreviousFiles, file]
        });
      }
    },
    true
  );

  const handleCompare = async (resumeJobId?: string) => {
    if (!activeSession) return;
    if (!activeSession.latestFile) {
        updateCompareSession(activeSession.id, { error: "Latest Cycle Report is required." });
        return;
    }
    if (!activeSession.closestPreviousFile) {
        updateCompareSession(activeSession.id, { error: "Closest Previous Cycle Report is required." });
        return;
    }
    const requestFiles = [activeSession.latestFile, activeSession.closestPreviousFile, ...activeSession.olderPreviousFiles];
    if (resumeJobId && (activeSession.comparePendingFiles?.length !== requestFiles.length ||
        activeSession.comparePendingFiles?.some((file, index) => file !== requestFiles[index]))) {
      updateCompareSession(activeSession.id, { error: 'Reports changed; start a new comparison.' });
      return;
    }

    const runId = generateId();
    const currentRun = () => {
      const current = useAnalysisStore.getState().compareSessions.find(item => item.id === activeSession.id);
      if (current?.compareRunId !== runId) return false;
      if (current.latestFile !== activeSession.latestFile ||
          current.closestPreviousFile !== activeSession.closestPreviousFile ||
          current.olderPreviousFiles.length !== activeSession.olderPreviousFiles.length ||
          current.olderPreviousFiles.some((file, index) => file !== activeSession.olderPreviousFiles[index])) {
        updateCompareSession(activeSession.id, { loading: false, compareRunId: undefined, error: 'Reports changed; run comparison again.' });
        return false;
      }
      return true;
    };
    updateCompareSession(activeSession.id, {
      loading: true,
      error: null,
      compareRunId: runId,
      comparePendingJobId: resumeJobId,
      compareProgress: 'Uploading reports',
    });

    const formData = new FormData();
    formData.append('files', activeSession.latestFile);
    formData.append('files', activeSession.closestPreviousFile);
    activeSession.olderPreviousFiles.forEach(f => formData.append('files', f));

    try {
      if (!resumeJobId && activeSession.comparePendingJobId) {
        try {
          await apiClient.post('/jobs/' + activeSession.comparePendingJobId + '/cancel', null,
                              { params: { client_session_id: activeSession.id } });
        } catch (error: any) {
          if (![404, 410].includes(error?.response?.status)) throw error;
        }
      }
      const response = resumeJobId
        ? await apiClient.get('/jobs/' + resumeJobId, { params: { client_session_id: activeSession.id } })
        : await apiClient.post('/analyze/compare/jobs?client_session_id=' + encodeURIComponent(activeSession.id), formData, {
          headers: { 'Content-Type': 'multipart/form-data' }
        });
      let job = response.data;
      if (!currentRun()) {
        await apiClient.post('/jobs/' + job.job_id + '/cancel', null, { params: { client_session_id: activeSession.id } });
        return;
      }
      updateCompareSession(activeSession.id, { comparePendingJobId: job.job_id, comparePendingFiles: requestFiles });
      for (;;) {
        if (job.status === 'ready') break;
        if (['failed', 'cancelled'].includes(job.status)) {
          updateCompareSession(activeSession.id, { comparePendingJobId: undefined });
          throw new Error(job.error || 'Comparison failed.');
        }
        await new Promise(resolve => setTimeout(resolve, 400));
        const state = await apiClient.get('/jobs/' + job.job_id, { params: { client_session_id: activeSession.id } });
        if (!currentRun()) {
          await apiClient.post('/jobs/' + job.job_id + '/cancel', null, { params: { client_session_id: activeSession.id } });
          return;
        }
        job = state.data;
        updateCompareSession(activeSession.id, { compareProgress: job.stage + ' · ' + job.processed + (job.total ? '/' + job.total : '') + ' ' + (job.unit || '') });
      }
      const resultResponse = await apiClient.get('/jobs/' + job.job_id + '/result', { params: { client_session_id: activeSession.id } });
      if (!currentRun()) return;
      if (resultResponse.data.status === 'success') {
        const responseData = resultResponse.data;
        let flat: ExceptionRecord[] = [];
        Object.values(responseData.repeated).forEach((list: any) => {
          flat = [...flat, ...list];
        });
        const chain = responseData.chain_order;
        const latest = chain && chain.length > 0 ? chain[0] : '';

        updateCompareSession(activeSession.id, { 
            pendingChanges: undefined, pendingReviewProposals: undefined, approvedReviewProposals: undefined,
            selectedRowIds: undefined, check1YearSummary: undefined,
            repeatedData: flat, 
            latestFileName: latest,
            loading: false,
            chartData: undefined,
            resultMetadata: responseData.metadata,
            compareJobId: job.job_id,
            comparePendingJobId: undefined,
            compareCycleCount: chain.length,
            compareChainOrder: chain,
        });
        if (useAnalysisStore.getState().activeCompareTabId === activeSession.id) {
          setSelectedRow(null);
          setFilteredComparisonData(null);
          setConfigOpen(false);
          setResultTabIndex(0);
        }
      }
    } catch (err: any) {
      if (!currentRun()) return;
      console.error(err);
      const msg = apiErrorMessage(err, "Comparison failed.");
      updateCompareSession(activeSession.id, { error: msg, loading: false,
        ...([404, 410].includes(err.response?.status) ? { comparePendingJobId: undefined } : {}) });
    }
  };

  const handleCancelCompare = async () => {
    if (!activeSession) return;
    const session = activeSession;
    updateCompareSession(session.id, { loading: false, compareRunId: undefined, compareProgress: undefined });
    if (session.comparePendingJobId) {
      try {
        await apiClient.post('/jobs/' + session.comparePendingJobId + '/cancel', null, { params: { client_session_id: session.id } });
      } catch (error) {
        updateCompareSession(session.id, { error: apiErrorMessage(error, 'Unable to cancel comparison.') });
      }
    }
  };

  const handleDownload = async () => {
      if (!activeSession) return;
      setIsExporting(true);
      setToast({ open: true, message: 'Generating Report...', severity: 'info' });

      try {
          const parsedMeta = parseMetadataFromFileName(activeSession.latestFileName || '');
          const payload = {
              data: activeSession.repeatedData,
              metadata: {
                  ...activeSession.resultMetadata,
                  filename: activeSession.latestFileName,
                  // Include optional fields for conditional naming
                  task_no: activeSession.resultMetadata?.task_no || parsedMeta.task_no,
                  station_start: activeSession.resultMetadata?.station_start || parsedMeta.station_start,
                  station_end: activeSession.resultMetadata?.station_end || parsedMeta.station_end
              }
          };

          const response = await apiClient.post('/export/compare/generate', payload, { 
              responseType: 'blob' 
          });
          
          const contentDisposition = response.headers['content-disposition'];
          let filename = 'Repeated_Exception_Report.xlsx';
          
          if (activeSession.latestFileName) {
              const prefix = activeSession.latestFileName.split('.').slice(0, -1).join('.');
              filename = `${prefix}_Compare_Report.xlsx`;
          }
          
          if (contentDisposition) {
              const filenameMatch = contentDisposition.match(/filename\*=utf-8''(.+)/i);
              const filenameMatch2 = contentDisposition.match(/filename="?([^"]+)"?/i);
              
              if (filenameMatch && filenameMatch[1]) {
                  filename = decodeURIComponent(filenameMatch[1]);
              } else if (filenameMatch2 && filenameMatch2[1]) {
                  filename = filenameMatch2[1];
              }
          }

          const url = window.URL.createObjectURL(new Blob([response.data]));
          const link = document.createElement('a');
          link.href = url;
          link.setAttribute('download', filename);
          document.body.appendChild(link);
          link.click();
          link.parentNode?.removeChild(link);
          window.URL.revokeObjectURL(url);
          
          setToast({ open: true, message: 'File Saved Successfully', severity: 'success' });
      } catch (err) {
          console.error("Export failed", err);
          if (activeSession) updateCompareSession(activeSession.id, { error: "Failed to download report." });
          setToast({ open: true, message: 'Export Failed', severity: 'error' });
      } finally {
          setIsExporting(false);
      }
  };

  /**
   * Phase 11 Issue 4: Handle batch edit confirm from BatchEditDialog
   * Applies selected field values to all selected rows in pendingChanges
   */
  const handleBatchEditConfirm = (changes: BatchEditValues) => {
    setBatchEditDialogOpen(false);
    if (!activeSession || selectedRowIds.size === 0 || Object.keys(changes).length === 0) return;

    const updatedMap = new Map(pendingChanges);
    selectedRowIds.forEach((rowId) => {
      const existing = updatedMap.get(rowId) || {};
      updatedMap.set(rowId, { ...existing, ...changes });
    });
    updateCompareSession(activeSession.id, { pendingChanges: updatedMap });
  };

  /**
   * Phase 11 Issue 4: Save all pending changes to the store
   * Commits pendingChanges into the session's repeatedData
   */
  const handleSaveEdit = () => {
    if (!activeSession || pendingChanges.size === 0) return;

    const updatedList = activeSession.repeatedData.map((row) => {
      const changes = pendingChanges.get(getFieldValue(row, 'exception_id', row.id));
      return changes ? { ...row, ...changes } as ExceptionRecord : row;
    });

    updateCompareSession(activeSession.id, {
      repeatedData: updatedList,
      approvedReviewProposals: [...approvedReviewProposals, ...pendingReviewProposals],
      pendingReviewProposals: [], pendingChanges: undefined, selectedRowIds: undefined,
    });
    setToast({ open: true, message: `Saved ${pendingChanges.size} record changes`, severity: 'success' });
  };

  /**
   * Phase 11 Issue 4: Discard all pending changes
   */
  const handleDiscardChanges = () => {
    if (!activeSession || pendingChanges.size === 0) return;
    updateCompareSession(activeSession.id, { pendingChanges: undefined, pendingReviewProposals: [], selectedRowIds: undefined });
    setToast({ open: true, message: 'All pending changes discarded', severity: 'info' });
  };

  const handleCheckKeepMonitoring = () => {
    if (!activeSession || isChecking1Year || isSaving) return;
    const staged = new Map(pendingChanges);
    let count = 0;
    for (const row of getRealData()) {
      const id = String(getFieldValue(row, 'exception_id', row.id));
      const changes = staged.get(id);
      if (changes?.action !== undefined) continue;
      const level = getFieldValue(row, 'level', '') || getFieldValue(row, 'Level', '');
      if (shouldKeepMonitoring(getFieldValue(row, 'exception_type', ''), level, effectiveComparisonAction(row))) {
        staged.set(id, { ...changes, action: KEEP_MONITORING_ACTION });
        count++;
      }
    }
    if (count) updateCompareSession(activeSession.id, { pendingChanges: staged });
    setToast({
      open: true,
      message: count ? `Staged Keep monitoring for ${count} records. Use Save Edit to apply.` : 'No records need Keep monitoring.',
      severity: 'info',
    });
  };

  /**
   * Feature-001: Open Check 1 Year dialog
   */
  const handleOpenCheck1YearDialog = () => {
    if (!activeSession) {
      setToast({ open: true, message: 'No active session', severity: 'error' });
      return;
    }

    if (activeSession.repeatedData.length === 0) {
      setToast({ open: true, message: 'No repeated exceptions to check', severity: 'error' });
      return;
    }

    const realData = getRealData();
    if (realData.length === 0) {
      setToast({ open: true, message: 'No real data to check (only mock data exists)', severity: 'error' });
      return;
    }

    setCheck1YearDialogOpen(true);
  };

  /**
   * Feature-001: Handle Check 1 Year with options from dialog
   */
  const handleCheck1YearWithOptions = async (options: CheckOptions) => {
    if (!activeSession) return;

    setCheck1YearDialogOpen(false);
    updateCompareSession(activeSession.id, { checking1Year: true });
    setToast({ open: true, message: 'Checking 1 year records in database...', severity: 'info' });

    const realData = getRealData();

    try {
      // Parse the current cycle date from the filename
      const metadata = parseMetadataFromFileName(activeSession.latestFileName);
      
      // Use options from dialog for line filtering (when scope is 'specific')
      const filterLine = options.scope === 'specific' && options.filters?.line 
        ? options.filters.line 
        : metadata.line;
      const filterSection = options.scope === 'specific' && options.filters?.section 
        ? options.filters.section 
        : undefined;
      
      if (!filterLine || !metadata.track || (metadata.line && filterLine !== metadata.line)) {
        throw new Error('請使用報表的實際路線與方向進行一年紀錄檢查。');
      }
      // M5: Prepare exceptions data for the API using normalizer for consistent field names
      const exceptionsForCheck = realData.map(row => {
        const normalized = normalizeRecord(row);
        return {
          id: normalized.exception_id || normalized.id || '',
          exception_type: normalized.exception_type || '',
          level: normalized.level || '',
          max_location: normalized.max_location || 0,
          from_m: normalized.from_m || 0,
          to_m: normalized.to_m || 0,
          line: filterLine,
          track: metadata.track,
          section: normalized.section || filterSection || '',
          task_run_date: normalized.task_run_date || metadata.date_str || '',
          action: effectiveComparisonAction(row),
          current_check_result: normalized.check_result || '',
        };
      });

      const response = await check1YearRecords({
        current_date: metadata.date_str,
        line: filterLine,
        track: metadata.track,
        section: filterSection,
        session: canonicalBranch(filterLine, filterSection || metadata.section || '') || undefined,
        date_from: options.filters?.dateFrom,
        date_to: options.filters?.dateTo,
        exceptions: exceptionsForCheck,
      });

      // Backend returns { status, match_count, exceptions } — map to frontend field names
      const isSuccess = response.status === 'success' || response.success;
      if (isSuccess) {
        const current = useAnalysisStore.getState().compareSessions.find(session => session.id === activeSession.id);
        if (!current) return;
        const check1YearSummary = {
          checked: response.checked_count ?? exceptionsForCheck.length,
          matches: response.match_count ?? response.matched_count ?? 0,
          autoVerified: response.auto_verified_count ?? 0,
          reviewRequired: response.review_required_count ?? 0,
          unmatched: response.unmatched_count ?? 0,
          skipped: response.skipped_count ?? 0,
        };
        // Build matched map from updated exceptions returned by backend
        const updatedExceptions: Array<Record<string, any>> = response.exceptions || response.matches || [];
        const matchedMap = new Map<string, { reoccurrence_id: string; action: string }>();
        for (const exc of updatedExceptions) {
          const excId = exc.exception_id || exc.id || '';
          const excAction = exc.action || '';
          const excReoccurrenceId = exc.reoccurrence_id || '';
          if (excAction && (exc.check_1_year_status === 'auto_verified' || (!exc.check_1_year_status && excReoccurrenceId))) {
            matchedMap.set(excId, { reoccurrence_id: excReoccurrenceId, action: excAction });
          }
        }

        // M5: Use normalized ID for matching
        const updatedData = current.repeatedData.map(row => {
          const rowId = getFieldValue(row, 'exception_id', row.id);
          const match = matchedMap.get(rowId);
          if (match) {
            return {
              ...row,
              action: match.action,
              ...(match.reoccurrence_id ? { reoccurrence_id: match.reoccurrence_id } : {}),
            } as ExceptionRecord;
          }
          return row;
        });

        const staged = new Map(current.pendingChanges);
        updatedExceptions.filter(exc => exc.check_1_year_status === 'review_required').forEach(exc => {
          const id = String(exc.exception_id || exc.id || '');
          staged.set(id, {
            action: exc.proposed_action || exc.action,
            reoccurrence_id: exc.proposed_reoccurrence_id || exc.reoccurrence_id,
            ...staged.get(id),
          });
        });
        updateCompareSession(activeSession.id, { repeatedData: updatedData, pendingChanges: staged,
          pendingReviewProposals: response.review_proposals ?? [], check1YearSummary });

        const matchCount = response.match_count ?? response.matched_count ?? matchedMap.size;
        const checkedCount = response.checked_count ?? exceptionsForCheck.length;
        setToast({ 
          open: true, 
          message: `Found ${matchCount} matches in database (checked ${checkedCount} records)`, 
          severity: 'success' 
        });
      } else {
        setToast({ open: true, message: response.message || 'Check failed', severity: 'error' });
      }
    } catch (err: any) {
      const errorMsg = err.response?.data?.detail || err.message || 'Failed to check database';
      console.error("Check 1 year record failed:", err);
      setToast({ open: true, message: errorMsg, severity: 'error' });
    } finally {
      updateCompareSession(activeSession.id, { checking1Year: false });
    }
  };

  /**
   * Parse metadata from filename
   * Expected format: YYYYMMDD_LINE_TRACK_SECTION_... or YYYYMMDD_LINE_TASK_STATIONSTART-STATIONEND_...
   * 
   * Bug 10.6-4: Added task_run_date extraction from filename
   */
  function parseMetadataFromFileName(filename: string) {
    const parts = filename.replace(/\.[^/.]+$/, '').split('_');
    const custom = !!parts[3]?.includes('-');
    const fileDate = /^\d{8}$/.test(parts[0] || '') ? parts[0] : '';
    const identity = normalizeReportIdentity(parts[1] || '', custom ? '' : parts[3] || '');
    const fileTrack = parts[2] || '';
    const unique = (keys: string[]) => {
      const values = new Set((activeSession?.repeatedData || []).map(row => {
        const item = normalizeRecord(row) as Record<string, any>;
        return keys.map(key => item[key]).find(value => value !== undefined && value !== null && String(value).trim()) || '';
      }).map(String).filter(Boolean));
      return values.size === 1 ? [...values][0] : values.size ? '' : undefined;
    };
    const rowLine = unique(['line']);
    const rowSection = unique(['section']);
    const rowIdentity = rowLine ? normalizeReportIdentity(rowLine, rowSection || '') : null;
    return {
      ...(activeSession?.resultMetadata || {}),
      line: activeSession?.resultMetadata?.line || (rowLine !== undefined ? rowIdentity?.line || '' : identity.line),
      track: activeSession?.resultMetadata?.track || unique(['track']) ||
        (!custom && (normalizeDirection(fileTrack) || fileTrack.toUpperCase() === 'S1') ? fileTrack : ''),
      section: activeSession?.resultMetadata?.section || rowSection || identity.section,
      date_str: activeSession?.resultMetadata?.date_str || unique(['task_run_date', 'date_str']) || fileDate,
      task_run_date: activeSession?.resultMetadata?.date_str || unique(['task_run_date', 'date_str']) || fileDate,
      task_no: activeSession?.resultMetadata?.task_no || unique(['task_no']) || (custom ? parts[2] : undefined),
      station_start: activeSession?.resultMetadata?.station_start || unique(['station_start']) || (custom ? parts[3]?.split('-')[0] : parts[4]),
      station_end: activeSession?.resultMetadata?.station_end || unique(['station_end']) || (custom ? parts[3]?.split('-')[1] : parts[5]),
    };
  }

  /**
   * Feature-001: Get real data (non-mock) from active session
   * BUG-003 FIX: Check multiple possible ID fields (id, exception_id)
   * BUG 10.9-1 FIX: Enhanced ID extraction using fieldNormalizer for robustness
   * 
   * Backend may use different field names: 'exception_id', 'id', 'ID', 'Exception ID', etc.
   * The getFieldValue helper checks all possible formats from the FIELD_MAP.
   */
  const getRealData = () => {
    if (!activeSession) return [];
    
    const result = activeSession.repeatedData.filter(row => {
      // BUG 10.9-1 FIX: Use getFieldValue to check all possible ID field formats
      // This handles: 'exception_id', 'id', 'ID', and any other mapped formats
      const id = getFieldValue(row, 'exception_id', '') || 
                 (row as any).id || 
                 (row as any).exception_id ||
                 (row as any).ID ||
                 (row as any)['Exception ID'] ||
                 '';
      
      // Skip records without any valid ID
      if (!id) {
        console.warn('[getRealData] Record without ID detected, skipping:', row);
        return false;
      }
      
      // Filter out mock data records
      const idLower = String(id).toLowerCase();
      const isMockData = idLower.startsWith('mock-') || idLower.includes('mock_data');
      
      return !isMockData;
    });
    
    // Debug logging in development
    if (process.env.NODE_ENV === 'development') {
      console.debug('[getRealData] Filtered:', {
        total: activeSession.repeatedData.length,
        real: result.length,
        filtered: activeSession.repeatedData.length - result.length,
      });
    }
    
    return result;
  };

  /**
   * Feature-001: Detect section from repeated data
   * Returns the most common section in the data, defaults to 'Mainline'
   */
  const detectSection = (): string => parseMetadataFromFileName(activeSession?.latestFileName || '').section || '';

  /**
   * Feature-001: Open Save to DB dialog
   */
  const handleOpenSaveDialog = () => {
    if (!activeSession) {
      setToast({ open: true, message: 'No active session', severity: 'error' });
      return;
    }

    if (activeSession.repeatedData.length === 0) {
      setToast({ open: true, message: 'No repeated exceptions to save', severity: 'error' });
      return;
    }

    const realData = getRealData();
    if (realData.length === 0) {
      setToast({ open: true, message: 'No real data to save (only mock data exists)', severity: 'error' });
      return;
    }

    setSaveDialogOpen(true);
  };

  /**
   * Feature-001: Handle Save with options from dialog
   */
  const handleSaveWithOptions = async (options: SaveOptions) => {
    if (!activeSession) return;

    setSaveDialogOpen(false);
    setToast({ open: true, message: 'Saving to Database...', severity: 'info' });

    const realData = getRealData();

    try {
      // Parse metadata from filename
      const metadata = parseMetadataFromFileName(activeSession.latestFileName);
      const selectedBranch = canonicalBranch(options.line, options.section);
      if (!metadata.track || !metadata.date_str || !selectedBranch) {
        throw new Error('缺少明確方向、量測日期或分支，請檢查報表資料。');
      }
      for (const row of realData) {
        const item = normalizeRecord(row) as Record<string, any>;
        const identity = normalizeReportIdentity(String(item.line || metadata.line || options.line), String(item.section || ''));
        if (!identity.line || identity.line !== options.line ||
            (identity.branch && identity.branch !== selectedBranch) ||
            (item.track && normalizeDirection(String(item.track)) !== normalizeDirection(metadata.track))) {
          throw new Error('報表路線、分支或方向與儲存選擇不一致，請勿重新標記來源資料。');
        }
      }
      // Build comparison files list
      const comparisonFiles = activeSession.compareChainOrder || [
        activeSession.latestFile?.name, activeSession.closestPreviousFile?.name,
        ...activeSession.olderPreviousFiles.map(file => file.name),
      ].filter((name): name is string => !!name);

      // Use options from dialog for line and section
      // Report metadata remains authoritative after removing custom naming inputs.
      const effectiveTaskNo = metadata.task_no;
      const effectiveStationStart = metadata.station_start;
      const effectiveStationEnd = metadata.station_end;
      
      const response = await saveRepeatedRecords({
        line: options.line,
        session: selectedBranch,
        track: metadata.track,
        date_str: metadata.date_str,
        task_no: effectiveTaskNo,
        station_start: effectiveStationStart,
        station_end: effectiveStationEnd,
        task_run_date: metadata.task_run_date,
        repeated_exceptions: realData.map(row => ({
          ...row,
          Section: (normalizeRecord(row) as any).section || options.section,
          // Bug 10.9.1-5 FIX: Sync action field - use existing value or default to 'Pending'
          action: effectiveComparisonAction(row),
        })),
        latest_file_name: activeSession.latestFileName,
        comparison_files: comparisonFiles,
        approved_recurrence_links: approvedReviewProposals.map(proposal => ({
          exception_id: String(proposal.exception_id || ''),
          target_record_id: Number(proposal.target_record_id),
          target_version: String(proposal.target_version || ''),
        })),
      });

      const filteredCount = activeSession.repeatedData.length - realData.length;
      let message = `Saved ${response.saved_count} records to ${options.line} - ${options.section}`;
      if (filteredCount > 0) {
        message += ` (filtered ${filteredCount} mock records)`;
      }

      setToast({ open: true, message, severity: 'success' });
      updateCompareSession(activeSession.id, { approvedReviewProposals: [] });
    } catch (err: any) {
      const errorMsg = apiErrorMessage(err, 'Failed to save to database');
      console.error("Save to database failed:", err);
      setToast({ open: true, message: errorMsg, severity: 'error' });
    }
  };

  return (
    <Box sx={{ ...scrollablePageSx, width: '100%', gap: 0 }}>
      {/* Top Tab Bar */}
      <Paper elevation={1} square sx={{ display: 'flex', alignItems: 'center', bgcolor: 'background.paper', borderBottom: 1, borderColor: 'divider', zIndex: 10 }}>
        <Tabs 
            value={activeCompareTabId} 
            onChange={(_, val) => setActiveCompareTab(val)} 
            variant="scrollable" 
            scrollButtons="auto"
            sx={{ flexGrow: 1, minHeight: 48 }}
        >
            {compareSessions.map(session => (
                <Tab 
                    key={session.id} 
                    value={session.id} 
                    label={
                        <Box sx={{ display: 'flex', alignItems: 'center', textTransform: 'none' }}>
                            <Typography variant="body2" sx={{ mr: 1, fontWeight: activeCompareTabId === session.id ? 'bold' : 'normal' }}>
                                {session.label}
                            </Typography>
                            <Box 
                                component="span"
                                aria-label={`Close ${session.label}`}
                                onClick={(e) => handleCloseTab(e, session.id)}
                                sx={{ 
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    borderRadius: '50%', p: 0.2,
                                    '&:hover': { bgcolor: 'rgba(0,0,0,0.1)' } 
                                }}
                            >
                                <CloseIcon fontSize="small" sx={{ fontSize: '0.9rem' }} />
                            </Box>
                        </Box>
                    }
                    sx={{ minHeight: 48 }}
                />
            ))}
        </Tabs>
        <Stack direction="row" spacing={1} sx={{ p: 1, alignItems: 'center' }}>
            {/* Logic Button Left of New */}
            <Button 
                startIcon={<HelpOutlineIcon />} 
                variant="text" 
                size="small"
                onClick={() => setTutorialOpen(true)}
            >
                Logic
            </Button>
            <Button variant="outlined" size="small" startIcon={<AddIcon />} onClick={handleAddTab}>
                New
            </Button>
            <Button variant="outlined" color="error" size="small" startIcon={<RestartAltIcon />} onClick={handleResetAll} disabled={compareSessions.length === 0}>
                Reset
            </Button>
        </Stack>
      </Paper>

      {/* Main Content Split View (Config | Results) */}
      <Box sx={{ ...fillDataRegionSx, flexGrow: 1, flexDirection: { xs: 'column', md: 'row' }, overflowY: { xs: 'auto', md: 'hidden' } }}>
        
        {/* Left Side: Configuration (Collapsible) - Issue 1 */}
        {activeSession && (
            <Paper 
                elevation={3}
                component="aside" aria-label="Input Configuration"
                sx={{ 
                    width: { xs: '100%', md: configOpen ? 320 : 40 },
                    maxHeight: { xs: configOpen ? 'none' : 48, md: 'none' },
                    transition: 'width 180ms ease',
                    '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
                    display: 'flex', 
                    flexDirection: 'column', 
                    borderRight: 1, 
                    borderColor: 'divider',
                    flexShrink: 0,
                    overflow: 'hidden',
                    minHeight: 0,
                    bgcolor: 'background.default'
                }}
            >
                <Box sx={{ 
                    p: 1, 
                    display: 'flex', 
                    alignItems: 'center', 
                    justifyContent: configOpen ? 'space-between' : 'center', 
                    bgcolor: 'background.paper',
                    borderBottom: 1,
                    borderColor: 'divider'
                }}>
                    {configOpen && <Typography variant="subtitle2" fontWeight="bold">Input Configuration</Typography>}
                    <IconButton
                        size="small"
                        aria-label={configOpen ? 'Collapse input configuration' : 'Expand input configuration'}
                        aria-expanded={configOpen}
                        onClick={() => setConfigOpen(!configOpen)}
                    >
                        {configOpen ? <KeyboardArrowLeftIcon /> : <KeyboardArrowRightIcon />}
                    </IconButton>
                </Box>
                
                {configOpen && (
                    <Box sx={{ p: 2, overflowY: 'auto', flexGrow: 1, minHeight: 0 }}>
                        <Typography variant="caption" color="text.secondary" paragraph>
                            Strict Order: Latest &rarr; Previous.
                        </Typography>

                        <Stack spacing={2}>
                            {/* Latest */}
                            <Paper
                                variant="outlined"
                                {...latestDragHandlers}
                                sx={{
                                    p: 1.5,
                                    bgcolor: 'background.paper',
                                    border: '2px dashed',
                                    borderColor: latestDragActive ? 'primary.main' : 'divider',
                                    transition: 'border-color 0.15s ease',
                                }}
                            >
                                <Typography variant="caption" color="primary" fontWeight="bold">1. Latest Cycle (Newest) *</Typography>
                                <Button fullWidth component="label" variant="outlined" size="small" startIcon={<UploadFileIcon />} sx={{ mt: 1 }}>
                                    Select File
                                    <input type="file" hidden accept=".xlsx,.xls" onChange={handleLatestFileSelect} />
                                </Button>
                                <Box sx={{ mt: 0.5, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                    <Typography variant="caption" noWrap color="text.secondary" sx={{ flex: 1 }}>
                                        {activeSession.latestFile ? activeSession.latestFile.name : "None"}
                                    </Typography>
                                    {activeSession.latestFile && (
                                        <IconButton aria-label="Remove latest report" size="small" onClick={clearLatestFile} sx={{ p: 0.5 }}>
                                            <CloseIcon fontSize="small" sx={{ fontSize: 14 }} />
                                        </IconButton>
                                    )}
                                </Box>
                                {!activeSession.latestFile && (
                                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5, textAlign: 'center' }}>
                                        Drop file here or click Browse
                                    </Typography>
                                )}
                            </Paper>

                            {/* Closest Previous */}
                            <Paper
                                variant="outlined"
                                {...closestDragHandlers}
                                sx={{
                                    p: 1.5,
                                    bgcolor: 'background.paper',
                                    border: '2px dashed',
                                    borderColor: closestDragActive ? 'secondary.main' : 'divider',
                                    transition: 'border-color 0.15s ease',
                                }}
                            >
                                <Typography variant="caption" color="secondary" fontWeight="bold">2. Closest Previous Cycle *</Typography>
                                <Button fullWidth component="label" variant="outlined" size="small" startIcon={<UploadFileIcon />} sx={{ mt: 1 }}>
                                    Select File
                                    <input type="file" hidden accept=".xlsx,.xls" onChange={handleClosestFileSelect} />
                                </Button>
                                <Box sx={{ mt: 0.5, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                    <Typography variant="caption" noWrap color="text.secondary" sx={{ flex: 1 }}>
                                        {activeSession.closestPreviousFile ? activeSession.closestPreviousFile.name : "None"}
                                    </Typography>
                                    {activeSession.closestPreviousFile && (
                                        <IconButton aria-label="Remove previous report" size="small" onClick={clearClosestFile} sx={{ p: 0.5 }}>
                                            <CloseIcon fontSize="small" sx={{ fontSize: 14 }} />
                                        </IconButton>
                                    )}
                                </Box>
                                {!activeSession.closestPreviousFile && (
                                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5, textAlign: 'center' }}>
                                        Drop file here or click Browse
                                    </Typography>
                                )}
                            </Paper>

                            {/* Older */}
                            <Paper
                                variant="outlined"
                                {...olderDragHandlers}
                                sx={{
                                    p: 1.5,
                                    bgcolor: 'background.paper',
                                    border: '2px dashed',
                                    borderColor: olderDragActive ? 'primary.main' : 'divider',
                                    transition: 'border-color 0.15s ease',
                                }}
                            >
                                <Typography variant="caption" color="text.secondary" fontWeight="bold">3. Older Previous (Optional)</Typography>
                                <Button fullWidth component="label" variant="outlined" size="small" startIcon={<AddIcon />} sx={{ mt: 1 }}>
                                    Add Files
                                    <input type="file" hidden multiple accept=".xlsx,.xls" onChange={handleOlderFilesSelect} />
                                </Button>
                                <List dense sx={{ mt: 1, maxHeight: 100, overflow: 'auto', border: 1, borderColor: 'divider', borderRadius: 1 }}>
                                    {activeSession.olderPreviousFiles.map((f, i) => (
                                        <ListItem key={i} disablePadding secondaryAction={
                                            <IconButton edge="end" size="small" onClick={() => removeOlderFile(i)}>
                                                <DeleteIcon fontSize="small" sx={{ fontSize: 16 }} />
                                            </IconButton>
                                        }>
                                            <ListItemText primary={f.name} primaryTypographyProps={{ variant: 'caption', noWrap: true }} />
                                        </ListItem>
                                    ))}
                                    {activeSession.olderPreviousFiles.length === 0 && (
                                        <ListItem disablePadding sx={{ p: 1 }}><Typography variant="caption" color="text.disabled">No older files</Typography></ListItem>
                                    )}
                                </List>
                                {activeSession.olderPreviousFiles.length === 0 && (
                                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5, textAlign: 'center' }}>
                                        Drop file here or click Browse
                                    </Typography>
                                )}
                            </Paper>
                        </Stack>

                        {activeSession.error && <Alert severity="error" sx={{ mt: 2, fontSize: '0.8rem' }}>{activeSession.error}</Alert>}

                        <Button 
                            variant="contained" 
                            fullWidth 
                            size="large"
                            onClick={() => handleCompare()}
                            disabled={activeSession.loading || isChecking1Year || isSaving || pendingChanges.size > 0 || approvedReviewProposals.length > 0 || !activeSession.latestFile || !activeSession.closestPreviousFile}
                            startIcon={activeSession.loading ? <CircularProgress size={20} color="inherit" /> : <CompareArrowsIcon />}
                            sx={{ mt: 3 }}
                        >
                            {activeSession.loading ? "Running..." : "Compare"}
                        </Button>
                        {!activeSession.loading && activeSession.comparePendingJobId && (
                          <Button fullWidth onClick={() => handleCompare(activeSession.comparePendingJobId)}>Resume comparison status</Button>
                        )}
                    </Box>
                )}
            </Paper>
        )}

        {/* Right Side: Results Area (Tabs: Table / Chart) */}
        <Box sx={{ flexGrow: 1, flexShrink: { xs: 0, md: 1 }, display: 'flex', flexDirection: 'column', overflow: 'hidden', minWidth: 0, minHeight: { xs: 560, md: 0 } }}>
             {activeSession ? (
                <>
                    {/* Result Toolbar */}
                    <Box
                        aria-label="comparison result toolbar"
                        sx={{
                            borderBottom: 1,
                            borderColor: 'divider',
                            bgcolor: 'background.paper',
                            px: 2,
                            py: 1,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 1,
                        }}
                    >
                        <Box
                            sx={{
                                display: 'flex',
                                alignItems: { xs: 'stretch', md: 'center' },
                                justifyContent: 'space-between',
                                flexWrap: 'wrap',
                                gap: 1,
                            }}
                        >
                            <Tabs
                                value={resultTabIndex}
                                onChange={(_, v) => setResultTabIndex(v)}
                                sx={{ minHeight: 42, '& .MuiTab-root': { minHeight: 42, py: 0.5 } }}
                            >
                                <Tab icon={<TableChartIcon fontSize="small" />} iconPosition="start" label="Repeated Table" />
                                <Tab icon={<ShowChartIcon fontSize="small" />} iconPosition="start" label="Comparison Chart" />
                            </Tabs>

                            {activeSession.repeatedData.length > 0 && (
                                <Stack
                                    direction="row"
                                    spacing={1}
                                    alignItems="center"
                                    sx={{ flexWrap: 'wrap', rowGap: 1 }}
                                >
                                    <Typography variant="body2" color="success.main" fontWeight="bold">
                                        {activeSession.repeatedData.length} {activeSession.repeatedData.length === 1 ? 'Match' : 'Matches'}
                                    </Typography>
                                    {pendingChanges.size > 0 && (
                                        <Chip
                                            label={`${pendingChanges.size} pending`}
                                            size="small"
                                            color="warning"
                                            variant="outlined"
                                        />
                                    )}
                                </Stack>
                            )}
                        </Box>

                        {activeSession.repeatedData.length > 0 && (
                            <Stack
                                direction={{ xs: 'column', xl: 'row' }}
                                spacing={1}
                                alignItems={{ xs: 'stretch', xl: 'center' }}
                            >
                                {pendingReviewProposals.length > 0 && (
                                  <Alert severity="warning" icon={<HelpOutlineIcon />} sx={{ width: '100%' }}>
                                    Check 1 Year 有 {activeSession.check1YearSummary?.reviewRequired ?? pendingReviewProposals.length} 筆需要複核。請檢查粉紅列及橙色 proposed 欄位，先 Save Edit，再 Save to DB。
                                  </Alert>
                                )}
                                <Stack
                                    aria-label="edit actions"
                                    direction="row"
                                    spacing={1}
                                    useFlexGap
                                    flexWrap="wrap"
                                    alignItems="center"
                                    sx={{ minWidth: 0 }}
                                >
                                    <Button
                                        variant="outlined"
                                        size="small"
                                        color="primary"
                                        startIcon={<EditIcon />}
                                        onClick={() => setBatchEditDialogOpen(true)}
                                        disabled={selectedRowIds.size === 0}
                                    >
                                        Batch Edit ({selectedRowIds.size})
                                    </Button>
                                    <Button
                                        variant="contained"
                                        size="small"
                                        color="warning"
                                        startIcon={<SaveIcon />}
                                        onClick={handleSaveEdit}
                                        disabled={pendingChanges.size === 0}
                                    >
                                        Save Edit
                                    </Button>
                                    <Button
                                        variant="outlined"
                                        size="small"
                                        color="inherit"
                                        startIcon={<UndoIcon />}
                                        onClick={handleDiscardChanges}
                                        disabled={pendingChanges.size === 0}
                                    >
                                        Discard
                                    </Button>
                                </Stack>

                                <Divider flexItem orientation="horizontal" sx={{ display: { xs: 'block', xl: 'none' } }} />
                                <Divider flexItem orientation="vertical" sx={{ display: { xs: 'none', xl: 'block' } }} />

                                <Stack
                                    aria-label="follow-up actions"
                                    direction="row"
                                    spacing={1}
                                    useFlexGap
                                    flexWrap="wrap"
                                    alignItems="center"
                                    sx={{ minWidth: 0 }}
                                >
                                    <Tooltip title="Check if exceptions have been verified in the database within the past year">
                                        <span>
                                        <Button
                                            variant="outlined"
                                            size="small"
                                            color="info"
                                            startIcon={isChecking1Year ? <CircularProgress size={16} /> : <HistoryIcon />}
                                            onClick={handleOpenCheck1YearDialog}
                                            disabled={isChecking1Year || pendingChanges.size > 0 || approvedReviewProposals.length > 0}
                                        >
                                            {isChecking1Year ? 'Checking...' : 'Check 1 Year Record'}
                                        </Button>
                                        </span>
                                    </Tooltip>
                                    <Button
                                        variant="outlined"
                                        size="small"
                                        onClick={handleCheckKeepMonitoring}
                                        disabled={isChecking1Year || isSaving}
                                    >
                                        Check Keep Monitoring
                                    </Button>
                                    <Button
                                        variant="outlined"
                                        size="small"
                                        color="success"
                                        startIcon={<DownloadIcon />}
                                        onClick={handleDownload}
                                        disabled={isExporting}
                                    >
                                        {isExporting ? 'Exporting...' : 'Export'}
                                    </Button>
                                    <Button
                                        variant="contained"
                                        size="small"
                                        color="secondary"
                                        startIcon={<SaveIcon />}
                                        onClick={handleOpenSaveDialog}
                                        disabled={isSaving || pendingChanges.size > 0}
                                    >
                                        {isSaving ? 'Saving...' : 'Save to DB'}
                                    </Button>
                                </Stack>
                            </Stack>
                        )}
                    </Box>

                    {/* Result Content (Scrollable) */}
                    <Box sx={{ flexGrow: 1, minHeight: 0, overflow: 'hidden', position: 'relative', bgcolor: 'background.default' }}>
                        {activeSession.loading && (
                            <Box role="region" aria-label="Comparison results working" aria-busy={true} sx={{ position: 'absolute', inset: 0, zIndex: 2, bgcolor: 'background.default', p: 3, display: 'flex', alignItems: 'flex-start', justifyContent: 'center' }}>
                                <Stack alignItems="center" spacing={2}>
                                  <TaskLoadingState stage="detecting" />
                                  <Typography role="status">{activeSession.compareProgress || 'Preparing comparison'}</Typography>
                                  <Button onClick={handleCancelCompare}>Cancel comparison</Button>
                                </Stack>
                            </Box>
                        )}
                        {isExporting && (
                            <Box sx={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 3, p: 2, bgcolor: 'background.default' }}>
                                <TaskLoadingState stage="exporting" exportMode />
                            </Box>
                        )}
                        {idleWorkspace && <AnalysisWorkspaceSkeleton comparison />}
                        {!idleWorkspace && resultTabIndex === 0 && (
                            <Box sx={{ height: '100%', width: '100%', minWidth: 0, p: 2, overflow: 'auto', boxSizing: 'border-box' }}>
                                <Paper elevation={0} sx={{ minHeight: '100%', display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                                    {/* Phase 12 Issue 2: Collapsible filter panel */}
                                    <ComparisonFilterPanel
                                        key={activeSession.id}
                                        data={filterRows}
                                        onFilteredDataChange={setFilteredComparisonData}
                                    />
                                    <Box sx={{ flex: '1 0 360px', minWidth: 0, overflow: 'hidden', position: 'relative' }}>
                                    <Box sx={{ position: 'absolute', inset: 0 }}>
                                    <ComparisonDataGrid 
                                        data={filteredComparisonData ?? filterRows}
                                        hasAnalyzed={!!activeSession.latestFileName}
                                        onRowUpdate={handleRowUpdate} 
                                        onRowClick={handleRowClick}
                                        onViewChart={handleViewChart}
                                        selectedRowIds={selectedRowIds}
                                        onSelectionChange={ids => updateCompareSession(activeSession.id, { selectedRowIds: ids })}
                                        columnVisibilityModel={activeSession.columnVisibilityModel ?? {}}
                                        onColumnVisibilityModelChange={model => updateCompareSession(activeSession.id, { columnVisibilityModel: model })}
                                        freezeThrough={activeSession.freezeThrough}
                                        onFreezeThroughChange={field => updateCompareSession(activeSession.id, { freezeThrough: field })}
                                        pendingChanges={pendingChanges}
                                        reviewIds={new Set(pendingReviewProposals.map(proposal => String(proposal.exception_id || '')))}
                                        metadata={tableMetadata}
                                    />
                                    </Box>
                                    </Box>
                                </Paper>
                            </Box>
                        )}
                        {!idleWorkspace && resultTabIndex === 1 && (
                            <Box sx={{ height: '100%', width: '100%', p: 2 }}>
                                <Paper elevation={2} sx={{ height: '100%', p: 1, overflow: 'hidden' }}>
                                    <ComparisonChart 
                                        chartData={activeSession.chartData} 
                                        selectedRow={selectedRow}
                                        onClearSelection={() => setSelectedRow(null)}
                                        sessionId={activeSession.id}
                                        onViewportChange={(from, to) => {
                                          if (selectedRow) setChartViewport(previous =>
                                            previous?.rowId === selectedRow.id && previous.from === from && previous.to === to
                                              ? previous : { rowId: selectedRow.id, from, to });
                                        }}
                                    />
                                </Paper>
                            </Box>
                        )}
                    </Box>
                </>
            ) : (
                <Box sx={{ p: 3 }}>Select a tab</Box>
            )}
        </Box>
      </Box>

      <AlgorithmTutorialDialog 
        open={tutorialOpen} 
        onClose={() => setTutorialOpen(false)} 
      />

      {/* Feature-001: Save to DB Dialog */}
      <SaveToDBDialog
        open={saveDialogOpen}
        onClose={() => setSaveDialogOpen(false)}
        onSave={handleSaveWithOptions}
        recordCount={getRealData().length}
        detectedLine={parseMetadataFromFileName(activeSession?.latestFileName || '').line}
        detectedSection={detectSection()}
        isSaving={isSaving}
      />

      {/* Feature-001: Check 1 Year Record Dialog */}
      <Check1YearDialog
        open={check1YearDialogOpen}
        onClose={() => setCheck1YearDialogOpen(false)}
        onCheck={handleCheck1YearWithOptions}
        recordCount={getRealData().length}
        detectedLine={parseMetadataFromFileName(activeSession?.latestFileName || '').line}
        detectedSection={detectSection()}
        isChecking={isChecking1Year}
      />

      {/* Phase 11 Issue 4: Batch Edit Dialog */}
      <BatchEditDialog
        open={batchEditDialogOpen}
        selectedCount={selectedRowIds.size}
        onConfirm={handleBatchEditConfirm}
        onClose={() => setBatchEditDialogOpen(false)}
      />

      <Snackbar 
        open={toast.open} 
        autoHideDuration={6000} 
        onClose={handleCloseToast}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert onClose={handleCloseToast} severity={toast.severity} sx={{ width: '100%' }}>
            {toast.message}
        </Alert>
      </Snackbar>
    </Box>
  );
};

export default HistoryCompareView;
