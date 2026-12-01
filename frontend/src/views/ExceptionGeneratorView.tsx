import React, { useEffect, useState } from 'react';
import {
  Box, Button, Card, CardContent, FormControl, InputLabel,
  MenuItem, Select, TextField, Typography, CircularProgress,
  Alert, ToggleButton, ToggleButtonGroup, Stack, Paper, Tabs, Tab, Snackbar, Chip
} from '@mui/material';
import { LocalizationProvider } from '@mui/x-date-pickers';
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs';
import { DatePicker } from '@mui/x-date-pickers/DatePicker';
import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import BarChartIcon from '@mui/icons-material/BarChart';
import TableChartIcon from '@mui/icons-material/TableChart';
import CloseIcon from '@mui/icons-material/Close';
import AddIcon from '@mui/icons-material/Add';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import DownloadIcon from '@mui/icons-material/Download';
import UploadIcon from '@mui/icons-material/Upload';
import ViewSidebarOutlinedIcon from '@mui/icons-material/ViewSidebarOutlined';
// SaveIcon removed - Sub-module 1 deprecated

import HelpOutlineIcon from '@mui/icons-material/HelpOutline';

import apiClient from '../api/client';
import { AnalysisMode, AnalyzeRequest, AnalysisResponse, BackgroundJob } from '../types/api';
import { isActiveJob, jobErrorMessage, JOB_REQUEST_TIMEOUT, waitForJob } from '../api/analysisJobs';
import ChartComponent from '../components/ChartComponent';
import ExceptionList from '../components/ExceptionList';
import ExceptionTable from '../components/ExceptionTable';
import { useAnalysisStore, createAnalysisSession } from '../store/useAnalysisStore';
// useDatabaseStore removed - Sub-module 1 (Exception Record) deprecated
import ExceptionAlgorithmDialog from '../components/ExceptionGenerator/ExceptionAlgorithmDialog';
import QuickRunTable from '../components/ExceptionGenerator/QuickRunTable';
import TaskLoadingState from '../components/TaskLoadingState';
import AnalysisWorkspaceSkeleton from '../components/AnalysisWorkspaceSkeleton';
import { fillDataRegionSx, scrollablePageSx } from '../utils/pageLayout';
import { RUN_PRESETS, RunPreset, analysisContextForRun } from '../config/tov1050';
import { PARENT_LINES, sectionsForLine, sectionOptionsForLine, lineDefinition } from '../config/lineCatalog';

// Enable custom parsing for dayjs
dayjs.extend(customParseFormat);

// Section Options Configuration

const ExceptionGeneratorView = () => {
  const {
    analysisSessions,
    activeAnalysisTabId,
    addAnalysisSession,
    removeAnalysisSession,
    updateAnalysisSession,
    setActiveAnalysisTab,
    resetAnalysisSessions, ensureAnalysisSession
  } = useAnalysisStore();

  // Sub-module 1 (Save to DB) deprecated - removed saveExceptionRecords

  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [toast, setToast] = useState<{ open: boolean; message: string; severity: 'info' | 'success' | 'error' }>({ open: false, message: '', severity: 'info' });
  const [isDragActive, setIsDragActive] = React.useState(false);
  const reportInput = React.useRef<HTMLInputElement>(null);

  const handleCloseToast = () => setToast({ ...toast, open: false });

  const handleAddTab = () => {
    addAnalysisSession(createAnalysisSession(`Analysis ${analysisSessions.length + 1}`));
  };

  const handleCloseTab = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    const session = useAnalysisStore.getState().analysisSessions.find(s => s.id === id);
    [session?.analysisJob, session?.exportJob].forEach(job => {
      if (isActiveJob(job)) void apiClient.post(`/jobs/${job!.job_id}/cancel`, null, {
        params: { client_session_id: id }, timeout: JOB_REQUEST_TIMEOUT,
      }).catch(() => undefined);
    });
    removeAnalysisSession(id);
  };

  const handleResetAll = () => {
    if (window.confirm("Are you sure you want to close all tabs and reset?")) {
        analysisSessions.forEach(session => [session.analysisJob, session.exportJob].forEach(job => {
          if (isActiveJob(job)) void apiClient.post(`/jobs/${job!.job_id}/cancel`, null, {
            params: { client_session_id: session.id }, timeout: JOB_REQUEST_TIMEOUT,
          }).catch(() => undefined);
        }));
        resetAnalysisSessions();
    }
  };

  // --- Active Session Handlers ---

  useEffect(() => { ensureAnalysisSession(); }, [analysisSessions.length, activeAnalysisTabId, ensureAnalysisSession]);
  const activeSession = analysisSessions.find(s => s.id === activeAnalysisTabId);
  const exporting = !!activeSession?.exporting;
  const rawOverview = activeSession?.result?.analysis_mode === 'raw_overview';
  const reportReview = Boolean(activeSession?.reportReview);

  const selectedRunPreset = activeSession
    ? RUN_PRESETS.find(preset => {
      const context = analysisContextForRun(preset);
      return preset.supported && context.line === activeSession.line
        && context.track === activeSession.track
        && context.section === activeSession.section
        && context.taskNo === activeSession.taskNo
        && context.stationStart === activeSession.stationStart
        && context.stationEnd === activeSession.stationEnd;
    }) || null
    : null;

  const toggleConfiguration = () => {
    if (activeSession) updateAnalysisSession(activeSession.id, { configCollapsed: !activeSession.configCollapsed });
  };

  const applyRunPreset = (preset: RunPreset) => {
    if (!activeSession || !preset.supported) return;
    updateAnalysisSession(activeSession.id, {
      ...analysisContextForRun(preset),
      result: null,
      error: null,
    });
  };

  const handleOpenFile = async () => {
    if (!activeSession) return;
    if (window.electronAPI) {
      const path = await window.electronAPI.openFile();
      if (path) {
          const fileName = path.split('\\').pop()?.split('/').pop() || path;
          updateAnalysisSession(activeSession.id, { filePath: path, label: fileName });
      }
    } else {
      updateAnalysisSession(activeSession.id, { error: '請在 Data File Path 輸入本機檔案的完整路徑，或使用桌面版 Browse 選取檔案。' });
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragActive(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragActive(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragActive(false);
    if (!activeSession || activeSession.loading || isActiveJob(activeSession.analysisJob)) return;
    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;
    const filePath = (files[0] as any).path;
    if (filePath) {
      const fileName = filePath.split('\\').pop()?.split('/').pop() || filePath;
      updateAnalysisSession(activeSession.id, { filePath, label: fileName });
    } else {
      updateAnalysisSession(activeSession.id, { error: '瀏覽器無法提供完整檔案路徑；請輸入 Data File Path 或使用桌面版 Browse。' });
    }
  };

  const handleAnalyze = async (mode: AnalysisMode = 'median') => {
    if (!activeSession || activeSession.loading || isActiveJob(activeSession.analysisJob)) return;
    if (!activeSession.filePath) {
      updateAnalysisSession(activeSession.id, { error: "Please select a data file first." });
      return;
    }
    if (!activeSession.stationStart || !activeSession.stationEnd) {
      updateAnalysisSession(activeSession.id, {
        error: "Please enter Station Start and Station End before analysis. These fields define the output report context.",
      });
      return;
    }

    const session = activeSession;
    updateAnalysisSession(session.id, { loading: true, error: null, analysisJob: null, result: null,
      analysisMode: mode, selectedExceptionId: null, viewMode: 'graph', exportJob: null, downloadStatus: null });
    const payload: AnalyzeRequest = {
      file_path: session.filePath, line: session.line, section: session.section,
      track: session.track, date_str: session.dateStr, task_no: session.taskNo,
      station_start: session.stationStart, station_end: session.stationEnd,
      client_session_id: session.id, analysis_mode: mode, chart_data_mode: mode === 'median' ? 'chainage_median' : 'raw',
    };
    try {
      const response = await apiClient.post<BackgroundJob>('/analysis/jobs', payload, { timeout: JOB_REQUEST_TIMEOUT });
      const current = getSession(session.id);
      if (!current) {
        void apiClient.post(`/jobs/${response.data.job_id}/cancel`, null, {
          params: { client_session_id: session.id }, timeout: JOB_REQUEST_TIMEOUT,
        }).catch(() => undefined);
        return;
      }
      updateAnalysisSession(session.id, { analysisJob: response.data });
      await observeAnalysis(session.id, response.data);
    } catch (error) {
      updateAnalysisSession(session.id, { loading: false, error: await jobErrorMessage(error, '分析失敗') });
    }
  };

  const getSession = (id: string) => useAnalysisStore.getState().analysisSessions.find(s => s.id === id);
  const ownsJob = (id: string, job: BackgroundJob, kind: 'analysisJob' | 'exportJob') => (
    getSession(id)?.[kind]?.job_id === job.job_id
  );

  const observeAnalysis = async (id: string, initial: BackgroundJob) => {
    updateAnalysisSession(id, { loading: true, error: null });
    try {
      const ready = await waitForJob(initial, id,
        job => { if (ownsJob(id, initial, 'analysisJob')) updateAnalysisSession(id, { analysisJob: job }); },
        () => ownsJob(id, initial, 'analysisJob'));
      const response = await apiClient.get<AnalysisResponse>(`/jobs/${ready.job_id}/result`, {
        params: { client_session_id: id }, timeout: JOB_REQUEST_TIMEOUT,
      });
      if (ownsJob(id, initial, 'analysisJob')) updateAnalysisSession(id, {
        result: response.data, loading: false, exportJob: null, exporting: false, downloadStatus: null,
        selectedExceptionId: null, viewMode: 'graph',
      });
    } catch (error) {
      if (ownsJob(id, initial, 'analysisJob')) updateAnalysisSession(id, {
        error: await jobErrorMessage(error, getSession(id)?.reportReview ? '無法開啟 Excel 告警報表。' : '分析失敗'), loading: false,
      });
    }
  };

  const handleOpenReport = async (file: File) => {
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      setToast({ open: true, message: '請選擇 .xlsx Exception Report。', severity: 'error' });
      return;
    }
    const session = {
      ...createAnalysisSession(file.name), reportReview: true, configCollapsed: true, loading: true,
    };
    addAnalysisSession(session);
    const upload = new FormData();
    upload.append('file', file);
    try {
      const { data: job } = await apiClient.post<BackgroundJob>('/analyze/report-review/jobs', upload, {
        params: { client_session_id: session.id }, timeout: 120_000,
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: ({ loaded, total }) => {
          const current = getSession(session.id);
          if (current?.loading && !current.analysisJob) {
            updateAnalysisSession(session.id, { reportUpload: { processed: loaded, total } });
          }
        },
      });
      if (!getSession(session.id)) {
        void apiClient.post(`/jobs/${job.job_id}/cancel`, null, {
          params: { client_session_id: session.id }, timeout: JOB_REQUEST_TIMEOUT,
        }).catch(() => undefined);
        return;
      }
      updateAnalysisSession(session.id, { analysisJob: job, reportUpload: undefined });
      await observeAnalysis(session.id, job);
    } catch (error) {
      if (getSession(session.id)) updateAnalysisSession(session.id, {
        loading: false, error: await jobErrorMessage(error, '無法開啟 Excel 告警報表。'),
      });
    }
  };

  const saveDownload = (response: any, fallback: string) => {
    const disposition = response.headers?.['content-disposition'];
    const encoded = disposition?.match(/filename\*=utf-8''([^;]+)/i);
    const plain = disposition?.match(/filename="?([^";]+)"?/i);
    const filename = encoded ? decodeURIComponent(encoded[1]) : plain?.[1] || fallback;
    const url = window.URL.createObjectURL(response.data instanceof Blob ? response.data : new Blob([response.data]));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => window.URL.revokeObjectURL(url), 1_000);
  };

  const downloadReport = async (id: string, job: BackgroundJob) => {
    if (!ownsJob(id, job, 'exportJob')) return;
    updateAnalysisSession(id, { downloadStatus: 'downloading', error: null });
    try {
      const response = await apiClient.get(`/jobs/${job.job_id}/download`, {
        params: { client_session_id: id }, responseType: 'blob', timeout: 300_000,
      });
      if (!ownsJob(id, job, 'exportJob')) return;
      saveDownload(response, 'Exception_Report.xlsx');
      updateAnalysisSession(id, { downloadStatus: 'downloaded' });
      setToast({ open: true, message: '報表已交由瀏覽器下載', severity: 'success' });
    } catch (error) {
      if (ownsJob(id, job, 'exportJob')) updateAnalysisSession(id, {
        error: await jobErrorMessage(error, '下載失敗，可重試下載'), downloadStatus: 'failed',
      });
    }
  };

  const observeExport = async (id: string, initial: BackgroundJob) => {
    updateAnalysisSession(id, { exporting: true, error: null });
    try {
      const ready = await waitForJob(initial, id,
        job => { if (ownsJob(id, initial, 'exportJob')) updateAnalysisSession(id, { exportJob: job }); },
        () => ownsJob(id, initial, 'exportJob'));
      await downloadReport(id, ready);
    } catch (error) {
      if (ownsJob(id, initial, 'exportJob')) updateAnalysisSession(id, {
        error: await jobErrorMessage(error, '報表產生失敗'),
      });
    } finally {
      if (ownsJob(id, initial, 'exportJob')) updateAnalysisSession(id, { exporting: false });
    }
  };

  const cancelJob = async (id: string, job: BackgroundJob, kind: 'analysisJob' | 'exportJob') => {
    try {
      const response = await apiClient.post<BackgroundJob>(`/jobs/${job.job_id}/cancel`, null, {
        params: { client_session_id: id }, timeout: JOB_REQUEST_TIMEOUT,
      });
      if (ownsJob(id, job, kind) && isActiveJob(getSession(id)?.[kind])) {
        updateAnalysisSession(id, { [kind]: response.data });
      }
    } catch (error) {
      if (ownsJob(id, job, kind)) updateAnalysisSession(id, { error: await jobErrorMessage(error, '無法取消，請重試') });
    }
  };

  const handleExport = async () => {
    if (!activeSession?.result || activeSession.exporting || activeSession.result.analysis_mode === 'raw_overview') return;
    const session = activeSession;
    updateAnalysisSession(session.id, { exporting: true, error: null });
    try {
      const response = await apiClient.post<BackgroundJob>('/export/report/jobs', {
        client_session_id: session.id, analysis_revision: session.result!.analysis_revision,
        chart_data_mode: 'chainage_median',
      }, { timeout: JOB_REQUEST_TIMEOUT });
      const current = getSession(session.id);
      if (!current || current.result?.analysis_revision !== session.result!.analysis_revision) {
        void apiClient.post(`/jobs/${response.data.job_id}/cancel`, null, {
          params: { client_session_id: session.id }, timeout: JOB_REQUEST_TIMEOUT,
        }).catch(() => undefined);
        return;
      }
      updateAnalysisSession(session.id, { exportJob: response.data, exportMode: 'chainage_median', downloadStatus: null });
      await observeExport(session.id, response.data);
    } catch (error) {
      updateAnalysisSession(session.id, { error: await jobErrorMessage(error, '匯出失敗') });
    } finally {
      updateAnalysisSession(session.id, { exporting: false });
    }
  };

  // Sub-module 1 (Save to DB) has been deprecated and removed
  // Use History Compare module -> Save to DB for repeated exceptions

  // Dynamic Section Logic for Active Session
  useEffect(() => {
    if (!activeSession || activeSession.reportReview) return;
      const validSections = sectionsForLine(activeSession.line);
    if (!validSections.includes(activeSession.section)) {
       updateAnalysisSession(activeSession.id, {
         section: validSections[0] || '',
         result: null,
         error: null,
       });
    }
  }, [activeSession?.line]); // Only run when line changes

  const renderConfiguration = () => activeSession ? (
                <Box sx={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'stretch',
                    height: { xs: 'auto', lg: '100%' }, minHeight: 0, overflowY: { lg: 'auto' },
                    pb: 2,
                    gap: 3,
                }}>
                    <Box sx={{
                        position: { xs: 'static', lg: 'sticky' }, top: 0, zIndex: 1,
                        bgcolor: 'background.default', width: '100%', flexShrink: 0,
                        py: 1.5, borderBottom: 1, borderColor: 'divider',
                    }}>
                        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}
                            alignItems={{ xs: 'stretch', sm: 'center' }} justifyContent="space-between">
                            <Typography variant="h6" component="h1">Input Configuration</Typography>
                            <Button
                                size="small" startIcon={<ViewSidebarOutlinedIcon />}
                                aria-expanded={true} aria-controls="generator-config-panel"
                                onClick={toggleConfiguration}
                            >收合</Button>
                        </Stack>
                        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                            {lineDefinition(activeSession.line)?.source_system === 'TOV640'
                              ? '告警判定與報表使用完整清理後的 DATAC 量測列。圖表概覽可取樣顯示。'
                              : '告警判定使用完整清理後資料。圖表及報表 ChartData 使用同里程的中位實測樣本。'}
                        </Typography>
                        {activeSession.error && !activeSession.result && <Alert severity="error" sx={{ mt: 1 }}>{activeSession.error}</Alert>}
                    </Box>

                    {(activeSession.loading || isActiveJob(activeSession.analysisJob)) && <TaskLoadingState stage="detecting" progress={activeSession.analysisJob} />}
                    {activeSession.analysisJob && <Stack direction="row" spacing={1}>
                      {isActiveJob(activeSession.analysisJob) && <Button onClick={() => cancelJob(activeSession.id, activeSession.analysisJob!, 'analysisJob')}>取消分析</Button>}
                      {!activeSession.loading && (isActiveJob(activeSession.analysisJob) || activeSession.analysisJob.status === 'ready') && <Button onClick={() => observeAnalysis(activeSession.id, activeSession.analysisJob!)}>重試查詢</Button>}
                    </Stack>}

                    <Card variant="outlined" sx={{ minWidth: 0, width: '100%', flexShrink: 0, boxShadow: 'none' }}>
                        <CardContent component="fieldset" disabled={activeSession.loading || isActiveJob(activeSession.analysisJob)} sx={{ border: 0, m: 0, p: { xs: 2, sm: 3 }, display: 'flex', flexDirection: 'column', gap: 3 }}>
                            {/* File Selection */}
                            <Box component="section" aria-labelledby="generator-file-title">
                            <Typography id="generator-file-title" variant="h6" component="h2" sx={{ mb: 1.5 }}>資料檔案</Typography>
                            <Box
                                onDragOver={handleDragOver}
                                onDragLeave={handleDragLeave}
                                onDrop={handleDrop}
                                sx={{
                                    border: '1px dashed',
                                    borderColor: isDragActive ? 'primary.main' : 'divider',
                                    borderRadius: 1,
                                    transition: 'border-color 0.15s ease',
                                    bgcolor: isDragActive ? 'action.hover' : 'background.default',
                                    p: { xs: 2, sm: 3 },
                                }}
                            >
                                <Typography variant="body2" sx={{ mb: 1.5 }}>拖放 CSV／DATAC 至此，或選取本機原始量測檔案。</Typography>
                                <Box sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 1, alignItems: 'stretch' }}>
                                    <TextField
                                        fullWidth
                                        label="Data File Path"
                                        value={activeSession.filePath}
                                        InputProps={{ readOnly: Boolean(window.electronAPI) }}
                                        onChange={event => updateAnalysisSession(activeSession.id, { filePath: event.target.value, error: null })}
                                        size="small"
                                        error={!activeSession.filePath && !!activeSession.error}
                                    />
                                    <Button
                                        variant="outlined"
                                        startIcon={<UploadFileIcon />}
                                        onClick={handleOpenFile}
                                        sx={{ whiteSpace: 'nowrap' }}
                                    >
                                        Browse
                                    </Button>
                                </Box>
                                {!activeSession.filePath && (
                                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5, textAlign: 'center' }}>
                                        Drop .csv or .datac file here or click Browse
                                    </Typography>
                                )}
                            </Box>
                            </Box>
                            <Box component="section" aria-labelledby="generator-context-title">
                            <Typography id="generator-context-title" variant="h6" component="h2" sx={{ mb: 1.5 }}>路線與任務</Typography>
                            <Alert severity="info">
                                請確認 Line／Track／Section。分析及 Exception Report 使用下方選擇值，覆蓋原檔的路線與方向標籤。
                            </Alert>
                            {/* Parameters */}
                            <Box sx={{ mt: 2, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2 }}>
                            <Box sx={{ gridColumn: '1 / -1' }}>
                                <QuickRunTable
                                    key={activeSession.id}
                                    disabled={activeSession.loading || isActiveJob(activeSession.analysisJob)}
                                    selected={selectedRunPreset}
                                    onSelect={applyRunPreset}
                                />
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.75 }}>
                                    <Typography variant="caption" color="text.secondary">
                                        選取車站組合即可帶入 Run List 設定，下方欄位仍可手動調整。
                                    </Typography>
                                    {!selectedRunPreset && (activeSession.taskNo || activeSession.stationStart || activeSession.stationEnd) && (
                                        <Chip size="small" variant="outlined" color="warning" label="Custom override" />
                                    )}
                                </Box>
                            </Box>
                                <FormControl fullWidth size="small">
                                    <InputLabel id="analysis-line-label">Line</InputLabel>
                                    <Select
                                        labelId="analysis-line-label"
                                        disabled={activeSession.loading || isActiveJob(activeSession.analysisJob)}
                                        value={activeSession.line}
                                        label="Line"
                                        onChange={(e) => {
                                            const nextLine = e.target.value;
                                            updateAnalysisSession(activeSession.id, {
                                                line: nextLine,
                                                section: sectionsForLine(nextLine)[0] || '',
                                                track: lineDefinition(nextLine)?.directions[0] || '',
                                                taskNo: undefined,
                                                stationStart: undefined,
                                                stationEnd: undefined,
                                                result: null,
                                                loading: false,
                                                error: null,
                                                selectedExceptionId: null,
                                            });
                                        }}
                                    >
                                        {PARENT_LINES.map((line) => <MenuItem key={line} value={line}>{line}</MenuItem>)}
                                    </Select>
                                </FormControl>

                                <FormControl fullWidth size="small">
                                    <InputLabel id="analysis-section-label">Section</InputLabel>
                                    <Select
                                        labelId="analysis-section-label"
                                        disabled={activeSession.loading || isActiveJob(activeSession.analysisJob)}
                                        value={activeSession.section}
                                        label="Section"
                                        onChange={(e) => updateAnalysisSession(activeSession.id, { section: e.target.value })}
                                    >
                                        {sectionOptionsForLine(activeSession.line).map((opt) => (
                                            <MenuItem key={opt.value} value={opt.value}>{opt.label}</MenuItem>
                                        ))}
                                    </Select>
                                </FormControl>

                                <FormControl fullWidth size="small">
                                    <InputLabel id="analysis-track-label">Track</InputLabel>
                                    <Select
                                        labelId="analysis-track-label"
                                        disabled={activeSession.loading || isActiveJob(activeSession.analysisJob)}
                                        value={activeSession.track}
                                        label="Track"
                                        onChange={(e) => updateAnalysisSession(activeSession.id, { track: e.target.value })}
                                    >
                                        {(lineDefinition(activeSession.line)?.directions ?? []).map((direction) => <MenuItem key={direction} value={direction}>{direction}</MenuItem>)}
                                    </Select>
                                </FormControl>

                                <LocalizationProvider dateAdapter={AdapterDayjs}>
                                    <DatePicker
                                        disabled={activeSession.loading || isActiveJob(activeSession.analysisJob)}
                                        label="Date"
                                        format="YYYYMMDD"
                                        value={activeSession.dateStr ? dayjs(activeSession.dateStr, 'YYYYMMDD') : null}
                                        onChange={(newValue) => {
                                            if (newValue) {
                                                updateAnalysisSession(activeSession.id, { dateStr: newValue.format('YYYYMMDD') });
                                            }
                                        }}
                                        slotProps={{ textField: { size: 'small', fullWidth: true } }}
                                    />
                                </LocalizationProvider>
                            </Box>

                            {/* TOV1050 output context */}
                            <Box sx={{ mt: 2, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 2 }}>
                                <TextField
                                    disabled={activeSession.loading || isActiveJob(activeSession.analysisJob)}
                                    label="Task Number (Optional)"
                                    placeholder="e.g., inspection task code"
                                    size="small"
                                    fullWidth
                                    value={activeSession.taskNo || ''}
                                    onChange={(e) => updateAnalysisSession(activeSession.id, {
                                        taskNo: e.target.value.trim() || undefined
                                    })}
                                    helperText="For custom naming"
                                />

                                <TextField
                                    disabled={activeSession.loading || isActiveJob(activeSession.analysisJob)}
                                    label="Station Start"
                                    placeholder="e.g., HUH, LOW"
                                    size="small"
                                    fullWidth
                                    value={activeSession.stationStart || ''}
                                    onChange={(e) => updateAnalysisSession(activeSession.id, {
                                        stationStart: e.target.value.trim().toUpperCase() || undefined
                                    })}
                                    helperText="報表起點車站"
                                />

                                <TextField
                                    disabled={activeSession.loading || isActiveJob(activeSession.analysisJob)}
                                    label="Station End"
                                    placeholder="e.g., TAP, KSR"
                                    size="small"
                                    fullWidth
                                    value={activeSession.stationEnd || ''}
                                    onChange={(e) => updateAnalysisSession(activeSession.id, {
                                        stationEnd: e.target.value.trim().toUpperCase() || undefined
                                    })}
                                    helperText="報表終點車站"
                                />
                            </Box>
                            </Box>
                            <Box component="section" aria-labelledby="generator-review-title" sx={{ pt: 2, borderTop: 1, borderColor: 'divider' }}>
                              <Typography id="generator-review-title" variant="h6" component="h2">確認並分析</Typography>
                              <Typography variant="body2" sx={{ mt: 1, overflowWrap: 'anywhere' }}>
                                {activeSession.line} ／ {activeSession.section} ／ {activeSession.track} · {activeSession.taskNo || '自訂任務'} · {activeSession.stationStart || '起點未設定'} → {activeSession.stationEnd || '終點未設定'} · {activeSession.dateStr}
                              </Typography>
                              {selectedRunPreset && <Typography variant="caption" color="text.secondary">{selectedRunPreset.sourceSystem} · Task Code {selectedRunPreset.taskCode}</Typography>}
                              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 2 }}>
                                <Button variant="contained" startIcon={activeSession.loading ? <CircularProgress size={20} color="inherit" /> : <PlayArrowIcon />}
                                  onClick={() => handleAnalyze('median')}
                                  disabled={activeSession.loading || isActiveJob(activeSession.analysisJob) || !activeSession.filePath}>
                                  {activeSession.loading ? 'Analyzing...' : 'Start Analysis'}
                                </Button>
                                <Button variant="outlined" onClick={() => handleAnalyze('raw_overview')}
                                  disabled={activeSession.loading || isActiveJob(activeSession.analysisJob) || !activeSession.filePath}>
                                  原始資料概覽
                                </Button>
                              </Stack>
                            </Box>
                        </CardContent>
                    </Card>
                </Box>
  ) : null;

  // --- Render ---

  return (
    <Box sx={{ ...scrollablePageSx, width: '100%', gap: 0 }}>
      {/* Top Bar: Tabs & Actions */}
      <Paper elevation={1} square sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', bgcolor: 'background.paper', borderBottom: 1, borderColor: 'divider' }}>
        <Tabs
            value={activeAnalysisTabId}
            onChange={(_, val) => setActiveAnalysisTab(val)}
            variant="scrollable"
            scrollButtons="auto"
            sx={{ flexGrow: 1, minWidth: 0, maxWidth: '100%', minHeight: 48 }}
        >
            {analysisSessions.map(session => (
                <Tab
                    key={session.id}
                    value={session.id}
                    label={
                        <Box sx={{ display: 'flex', alignItems: 'center', textTransform: 'none' }}>
                            <Typography variant="body2" sx={{ mr: 1, fontWeight: activeAnalysisTabId === session.id ? 'bold' : 'normal' }}>
                                {session.label}
                            </Typography>
                            <Box
                                component="span"
                                aria-label={`Close ${session.label}`}
                                onClick={(e) => handleCloseTab(e, session.id)}
                                sx={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    borderRadius: '50%',
                                    p: 0.2,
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
        <Stack direction="row" useFlexGap spacing={1} sx={{ p: 1, flexWrap: 'wrap' }}>
            <input
                ref={reportInput} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                aria-label="Excel Exception Report" hidden
                onChange={event => {
                    const file = event.target.files?.[0];
                    event.target.value = '';
                    if (file) void handleOpenReport(file);
                }}
            />
            <Button variant="outlined" size="small" startIcon={<UploadIcon />}
                onClick={() => reportInput.current?.click()}>
                開啟 Excel 告警報表
            </Button>
            {/* Logic Button Left of New Analysis */}
            <Button
                startIcon={<HelpOutlineIcon />}
                variant="text"
                size="small"
                onClick={() => setTutorialOpen(true)}
            >
                Logic
            </Button>
            <Button
                variant="outlined"
                size="small"
                startIcon={<AddIcon />}
                onClick={handleAddTab}
            >
                New Analysis
            </Button>
            <Button
                variant="outlined"
                color="error"
                size="small"
                startIcon={<RestartAltIcon />}
                onClick={handleResetAll}
                disabled={analysisSessions.length === 0}
            >
                Reset All
            </Button>
        </Stack>
      </Paper>

      {/* Main Content Area */}
      <Box sx={{ ...fillDataRegionSx, flexGrow: 1, flexDirection: { xs: 'column', lg: 'row' }, overflowY: { xs: 'auto', lg: 'hidden' } }}>
        {activeSession && !reportReview && (
          <Box component="aside" aria-label="Input Configuration"
            sx={{ width: { xs: '100%', lg: activeSession.configCollapsed ? 'auto' : 360 }, flexShrink: 0,
              minHeight: { lg: 0 }, overflowY: { lg: 'auto' }, borderRight: { lg: 1 }, borderColor: 'divider' }}>
            {activeSession.configCollapsed && (
              <Button startIcon={<ViewSidebarOutlinedIcon />} aria-label="展開 Input Configuration"
                aria-expanded={false} aria-controls="generator-config-panel" onClick={toggleConfiguration} sx={{ m: 1 }}>
                展開
              </Button>
            )}
            <Box id="generator-config-panel" hidden={activeSession.configCollapsed}
              sx={{ height: { lg: '100%' }, minHeight: 0 }}>{renderConfiguration()}</Box>
          </Box>
        )}
        <Box sx={{ flexGrow: 1, minWidth: 0, minHeight: 400, overflowY: 'auto' }}>
        {activeSession ? (
            // Show Active Session
            activeSession.result ? (
                // Result View
                <Box sx={{ display: 'flex', flexDirection: 'column', height: activeSession.viewMode === 'graph' ? 'auto' : '100%', minHeight: activeSession.viewMode === 'graph' ? '100%' : 0, width: '100%', flexShrink: 0 }}>
                     {/* Toolbar */}
                    <Paper
                        elevation={0}
                        sx={{
                        p: 1,
                        display: 'flex',
                        flexWrap: 'wrap',
                        gap: 1,
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        borderBottom: 1,
                        borderColor: 'divider'
                        }}
                    >
                        <Stack direction="row" useFlexGap spacing={1} alignItems="center" sx={{ flexWrap: 'wrap', minWidth: 0 }}>
                             <Typography variant="subtitle2" color="primary">
                                {activeSession.label}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                                {reportReview
                                  ? [activeSession.result.params.date_str, activeSession.result.params.line, activeSession.result.params.track,
                                     activeSession.result.params.section, activeSession.result.params.task_no,
                                     [activeSession.result.params.station_start, activeSession.result.params.station_end].filter(Boolean).join(' → ')]
                                    .filter(Boolean).join(' · ')
                                  : `${activeSession.line} - ${activeSession.track} - ${activeSession.section} (${activeSession.dateStr})`}
                            </Typography>
                            {!reportReview && <Button
                                variant="outlined"
                                size="small"
                                startIcon={exporting ? <CircularProgress size={16} /> : <DownloadIcon />}
                                onClick={() => void handleExport()}
                                disabled={rawOverview || exporting || activeSession.downloadStatus === 'downloading' || isActiveJob(activeSession.exportJob)}
                            >
                                匯出告警報表
                            </Button>}
                            {!reportReview && <Button variant="outlined" size="small"
                              onClick={() => handleAnalyze(rawOverview ? 'median' : 'raw_overview')}
                              disabled={activeSession.loading || exporting || activeSession.downloadStatus === 'downloading' || isActiveJob(activeSession.exportJob)}>
                              {rawOverview ? '返回告警分析' : '原始資料概覽'}
                            </Button>}
                        </Stack>

                        <ToggleButtonGroup
                            value={activeSession.viewMode}
                            exclusive
                            onChange={(_, newView) => {
                                if (newView) updateAnalysisSession(activeSession.id, { viewMode: newView });
                            }}
                            size="small"
                        >
                            <ToggleButton value="graph">
                                <BarChartIcon sx={{ mr: 1 }} /> Graph
                            </ToggleButton>
                            <ToggleButton value="table" disabled={rawOverview}>
                                <TableChartIcon sx={{ mr: 1 }} /> Table
                            </ToggleButton>
                        </ToggleButtonGroup>
                    </Paper>

                    {rawOverview && <Alert severity="info">原始資料概覽：略過告警偵測，不能匯出告警報表。切回告警分析會重新讀取原檔。</Alert>}
                    {reportReview && activeSession.result.report_diagnostics?.map(diagnostic =>
                      <Alert key={diagnostic} severity="info">{diagnostic}</Alert>,
                    )}
                    {exporting && (
                      <Box sx={{ px: 2, pt: 1 }}>
                        <TaskLoadingState stage="exporting" exportMode progress={activeSession.exportJob} />
                      </Box>
                    )}

                    {activeSession.error && <Alert severity="error">{activeSession.error}</Alert>}
                    {activeSession.exportJob && <Stack direction="row" spacing={1} sx={{ px: 2 }}>
                      {isActiveJob(activeSession.exportJob) && <Button onClick={() => cancelJob(activeSession.id, activeSession.exportJob!, 'exportJob')}>取消匯出</Button>}
                      {!exporting && isActiveJob(activeSession.exportJob) && <Button onClick={() => observeExport(activeSession.id, activeSession.exportJob!)}>重試查詢</Button>}
                      {activeSession.exportJob.status === 'ready' && activeSession.downloadStatus !== 'downloading' && <Button onClick={() => downloadReport(activeSession.id, activeSession.exportJob!)}>重新下載報表</Button>}
                      {activeSession.downloadStatus === 'downloading' && <Typography>正在下載報表…</Typography>}
                    </Stack>}
                    {/* Content */}
                    <Box sx={{ flex: activeSession.viewMode === 'graph' ? '1 0 auto' : '1 1 0', minHeight: 0, overflow: activeSession.viewMode === 'graph' ? 'visible' : 'hidden' }}>
                        {activeSession.viewMode === 'graph' ? (
                            <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, width: '100%', alignItems: 'stretch' }}>
                                <Box sx={{ flexGrow: 1, minHeight: 700, minWidth: 0 }}>
                                    <ChartComponent
                                        key={activeSession.id}
                                        result={activeSession.result}
                                        selectedExceptionId={activeSession.selectedExceptionId}
                                        onSelectException={(id) => updateAnalysisSession(activeSession.id, { selectedExceptionId: id })}
                                        sessionId={activeSession.id}
                                    />
                                </Box>
                                {!rawOverview && <Box sx={{ width: { xs: '100%', md: 320 }, height: { xs: 360, md: 700 }, flexShrink: 0, '& > .MuiPaper-root': { width: '100%' } }}>
                                    <ExceptionList
                                        result={activeSession.result}
                                        selectedExceptionId={activeSession.selectedExceptionId}
                                        onSelectException={(id) => updateAnalysisSession(activeSession.id, { selectedExceptionId: id })}
                                    />
                                </Box>}
                            </Box>
                        ) : (
                            <Box sx={{ width: '100%', height: '100%', p: 2 }}>
                                {/* Bug 10.6-4: Pass Task Run Data to ExceptionTable */}
                                <ExceptionTable
                                  result={activeSession.result}
                                  taskRunData={{
                                    line: reportReview ? activeSession.result.params.line : activeSession.line,
                                    track: reportReview ? activeSession.result.params.track : activeSession.track,
                                    task_no: reportReview ? activeSession.result.params.task_no : activeSession.taskNo,
                                    station_start: reportReview ? activeSession.result.params.station_start : activeSession.stationStart,
                                    station_end: reportReview ? activeSession.result.params.station_end : activeSession.stationEnd,
                                    task_run_date: reportReview ? activeSession.result.params.date_str : activeSession.dateStr,
                                  }}
                                />
                            </Box>
                        )}
                    </Box>
                </Box>
            ) : (
              reportReview ? (
                <Stack role="region" aria-label="Excel 例外報表回看" aria-busy={activeSession.loading} spacing={1} sx={{ p: 2 }}>
                  {activeSession.error && <Alert severity="error">{activeSession.error}</Alert>}
                  {activeSession.loading && <TaskLoadingState
                    reportReview
                    stage={activeSession.analysisJob ? 'reading_report' : 'uploading_report'}
                    progress={activeSession.analysisJob}
                    upload={activeSession.reportUpload}
                  />}
                  {isActiveJob(activeSession.analysisJob) &&
                    <Button onClick={() => cancelJob(activeSession.id, activeSession.analysisJob!, 'analysisJob')}>取消讀取</Button>}
                  {!activeSession.loading && (isActiveJob(activeSession.analysisJob) || activeSession.analysisJob?.status === 'ready') &&
                    <Button onClick={() => observeAnalysis(activeSession.id, activeSession.analysisJob!)}>重試查詢</Button>}
                </Stack>
              ) : activeSession.loading || isActiveJob(activeSession.analysisJob) ? (
                <Box role="region" aria-label="Analysis results working" aria-busy={true} sx={{ p: 3 }}><Typography color="text.secondary">正在分析資料，完成後結果會顯示於此。</Typography></Box>
              ) : <AnalysisWorkspaceSkeleton />
            )
        ) : (
             <Box sx={{ p: 3 }}>Select a tab</Box>
        )}
        </Box>
      </Box>

      <ExceptionAlgorithmDialog
        open={tutorialOpen}
        onClose={() => setTutorialOpen(false)}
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

export default ExceptionGeneratorView;
