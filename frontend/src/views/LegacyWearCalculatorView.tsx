import React, { useState } from 'react';
import {
  Alert, Box, Button, CircularProgress,
  Dialog, DialogActions, DialogContent, DialogTitle,
  FormControl, IconButton, InputLabel, MenuItem, Paper,
  Select, Stack, Tab, Tabs, TextField, Tooltip, Typography
} from '@mui/material';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import DeleteSweepIcon from '@mui/icons-material/DeleteSweep';
import DownloadIcon from '@mui/icons-material/Download';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import WireJobStatus from '../components/Calculation/WireJobStatus';
import { useWearStore, wearJobOwner } from '../store/useWearStore';
import { useWearRecordsStore } from '../store/useWearRecordsStore';
import WearResultTable from '../components/Calculation/WearResultTable';
import WearAlgorithmDialog from '../components/Calculation/WearAlgorithmDialog';
import WearRecordsPanel from '../components/Calculation/WearRecordsPanel';
import WearCycleStatusPanel from '../components/Calculation/WearCycleStatusPanel';
import WearAnalysisCharts from '../components/Calculation/WearAnalysisCharts';
import WearDashboardPanel from '../components/Calculation/WearDashboardPanel';
import WearProjectionPanel from '../components/Calculation/WearProjectionPanel';
import RemainingLifePanel from '../components/Calculation/RemainingLifePanel';
import WearFeatureToolbar, { type WearFeatureTab } from '../components/Calculation/WearFeatureToolbar';
import { scrollablePageSx } from '../utils/pageLayout';
import type { WearCycleSaveResponse, WireWearLineClass } from '../types/api';
import { exportWearCycleExcel } from '../api/client';
import { PARENT_LINES } from '../config/lineCatalog';

const formatFileSize = (size: number) => {
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
};

const LegacyWearCalculatorView: React.FC = () => {
  const {
    tabs, activeTabId,
    addTab, closeTab, setActiveTab,
    setLineClass, setCycleDate, addFile, removeFile, resetAll, resetTab,
    previewCycle, saveCycle, acceptConflict,
  } = useWearStore();
  const {
    duplicateConflict,
    clearDuplicateConflict,
    hasPendingChanges,
    shouldBlockNavigation,
    saveChanges,
    discardChanges,
    isSaving: recordsAreSaving,
  } = useWearRecordsStore();

  const activeTab = tabs.find(t => t.id === activeTabId)!;
  const {
    cyclePreview,
    cyclePreviewLoading,
    cycleSaveLoading,
    cycleError,
    lastCycleSave,
  } = activeTab;
  const showEmptySuccess = activeTab.hasAnalyzed
    && activeTab.wearResults.length === 0
    && !activeTab.isLoading
    && !activeTab.error;
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [algoOpen, setAlgoOpen] = useState(false);
  const [featureTab, setFeatureTab] = useState<WearFeatureTab>('analysis');
  const [pendingFeatureTab, setPendingFeatureTab] = useState<WearFeatureTab | null>(null);
  const [isDragActive, setIsDragActive] = useState(false);
  const [exportingTabs, setExportingTabs] = useState<Record<string, WearCycleSaveResponse | null>>({});
  const [exportErrors, setExportErrors] = useState<Record<string, string>>({});
  const isExporting = Boolean(lastCycleSave && exportingTabs[activeTabId] === lastCycleSave);
  const workBusy = cyclePreviewLoading || cycleSaveLoading || isExporting;

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragActive(false);
    Array.from(e.dataTransfer.files).forEach(addFile);
  };

  const handleInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) { Array.from(e.target.files).forEach(addFile); e.target.value = ''; }
  };

  const handleSaveWearRecords = async () => { const result = await saveCycle();
    if (!result) return;
    const records = useWearRecordsStore.getState();
    void records.loadDashboard();
    void records.loadProjection(records.wearThresholdMm);
    void records.loadRemainingLife(records.wearThresholdMm);
    if (!records.hasPendingChanges) void records.loadCycleWorkbench({ lineGroup: records.selectedLineGroup, lineClass: records.selectedLineClass, summaryOnly: false });
  };

  const handleFeatureTabChange = (nextTab: WearFeatureTab) => {
    if (nextTab === featureTab) return;
    if (featureTab === 'records' && hasPendingChanges && shouldBlockNavigation) {
      setPendingFeatureTab(nextTab);
      return;
    }
    setFeatureTab(nextTab);
  };

  const handleGuardSave = async () => {
    await saveChanges();
    if (!useWearRecordsStore.getState().hasPendingChanges && pendingFeatureTab) {
      setFeatureTab(pendingFeatureTab);
      setPendingFeatureTab(null);
    }
  };

  const handleGuardDiscard = () => {
    discardChanges();
    if (pendingFeatureTab) setFeatureTab(pendingFeatureTab);
    setPendingFeatureTab(null);
  };

  const handleDownloadExcel = async () => {
    if (!lastCycleSave) return;
    const tabId = activeTabId;
    const exportIsCurrent = () => useWearStore.getState().tabs.find(tab => tab.id === tabId)?.lastCycleSave === lastCycleSave;
    setExportingTabs(previous => ({ ...previous, [tabId]: lastCycleSave }));
    setExportErrors(previous => ({ ...previous, [tabId]: '' }));
    try {
      const blob = await exportWearCycleExcel({ lineGroup: lastCycleSave.lineGroup, cycleDate: lastCycleSave.cycleDate, lineClass: lastCycleSave.lineClass, cycleId: lastCycleSave.cycleId, namespace: lastCycleSave.namespace, jobSessionId: wearJobOwner(tabId) });
      if (!exportIsCurrent()) return;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${lastCycleSave.cycleDate}_${lastCycleSave.lineGroup}_Wear_Cycle.xlsx`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      if (!exportIsCurrent()) return;
      setExportErrors(previous => ({ ...previous, [tabId]: 'Excel 匯出失敗，請重試。' }));
    } finally {
      if (exportIsCurrent()) setExportingTabs(previous => ({ ...previous, [tabId]: null }));
    }
  };

  const renderAnalysis = () => (
    <>
      <Paper variant="outlined" component="section" aria-labelledby="wear-upload-title" sx={{ p: 2 }}>
        <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 2, mb: 3 }}>
          <Box>
            <Typography id="wear-upload-title" component="h1" variant="h5">Upload files</Typography>
            <Typography variant="body2" sx={{ mt: 0.75, color: 'text.secondary' }}>Add exception report files to create a wire wear analysis cycle.</Typography>
          </Box>
        </Box>
        <Stack direction="row" spacing={2} useFlexGap flexWrap="wrap" sx={{ mb: 2 }}>
          <Button variant="outlined" disabled={workBusy} onClick={() => inputRef.current?.click()}>加入 Exception Report</Button>
          <TextField size="small" type="date" label="Cycle date (optional)" value={cyclePreview?.cycleDate ?? activeTab.date} disabled={workBusy} onChange={event => setCycleDate(event.target.value)} InputLabelProps={{ shrink: true }} helperText="留空使用本批次最新量測日期" sx={{ width: 230 }} />
        </Stack>
        <Box
          role="button" tabIndex={0} aria-label="Upload XLSX exception report files"
          onDrop={event => { if (!workBusy) handleDrop(event); else event.preventDefault(); }} onDragEnter={(event) => { event.preventDefault(); setIsDragActive(true); }} onDragLeave={(event) => { event.preventDefault(); setIsDragActive(false); }} onDragOver={(event) => event.preventDefault()}
          onClick={() => { if (!workBusy) inputRef.current?.click(); }} onKeyDown={(event) => { if (!workBusy && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); inputRef.current?.click(); } }}
          sx={{ px: 2, py: 2, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center', cursor: 'pointer', border: '1px dashed', borderColor: isDragActive ? 'primary.main' : 'divider', borderRadius: 1, bgcolor: isDragActive ? 'action.selected' : 'background.paper', '&:hover': { borderColor: 'primary.main', bgcolor: 'action.hover' }, '&:focus-visible': { outline: '3px solid', outlineColor: 'primary.main', outlineOffset: 3 } }}
        >
          <Typography variant="body2">拖放報表至此，或點擊選取檔案</Typography>
          <Typography variant="caption" color="text.secondary">XLSX Exception Report · 每檔 256 MiB · 合計 512 MiB · 最多 24 份</Typography>
          <input ref={inputRef} type="file" aria-label="Exception Report" accept=".xlsx" hidden multiple onChange={handleInput} />
        </Box>
        {activeTab.uploadedFiles.length > 0 && (
          <Box sx={{ mt: 2, border: '1px solid', borderColor: 'divider', borderRadius: 1, overflow: 'hidden', bgcolor: 'background.paper' }}>
            {activeTab.uploadedFiles.map((file, index) => <Box key={file.name} sx={{ minHeight: 66, px: { xs: 1.5, sm: 2 }, display: 'grid', gridTemplateColumns: '34px minmax(0, 1fr) auto', alignItems: 'center', gap: 1.25, borderBottom: index === activeTab.uploadedFiles.length - 1 ? 0 : 1, borderColor: 'divider' }}><Box sx={{ width: 32, height: 32, display: 'grid', placeItems: 'center', borderRadius: 1, bgcolor: 'action.hover', color: 'primary.main' }}><DescriptionOutlinedIcon fontSize="small" /></Box><Box sx={{ minWidth: 0 }}><Typography sx={{ overflowWrap: 'anywhere', fontSize: '0.875rem', fontWeight: 700 }}>{file.name}</Typography><Typography variant="caption" color="text.secondary">XLSX · {formatFileSize(file.size)}</Typography></Box><IconButton aria-label={`Remove ${file.name}`} size="small" color="error" disabled={workBusy} onClick={(event) => { event.stopPropagation(); removeFile(file.name); }}><CloseIcon fontSize="small" /></IconButton></Box>)}
          </Box>
        )}
        {(
          <Box sx={{ mt: 2, px: { xs: 0, sm: 0.5 }, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.25 }}>
            <FormControl size="small" sx={{ minWidth: 146 }}><InputLabel id="wear-line-class-label">Line group</InputLabel><Select disabled={workBusy} labelId="wear-line-class-label" value={activeTab.lineClass} label="Line group" onChange={(event) => setLineClass(event.target.value as WireWearLineClass)}>{PARENT_LINES.map(line => <MenuItem key={line} value={line}>{line}</MenuItem>)}</Select></FormControl>
          </Box>
        )}
        {(activeTab.error || cycleError || exportErrors[activeTabId]) && <Alert severity="error" sx={{ mt: 2 }}>{activeTab.error || cycleError || exportErrors[activeTabId]}</Alert>}
        <Box sx={{ mt: 2.5, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 }}>
          <Button variant="contained" disabled={activeTab.uploadedFiles.length === 0 || workBusy} onClick={() => void previewCycle()} startIcon={cyclePreviewLoading ? <CircularProgress size={16} color="inherit" /> : <FolderOpenOutlinedIcon />} sx={{ minWidth: 154 }}>{cyclePreviewLoading ? 'Analyzing...' : 'Process files'}</Button>
          <Button variant="outlined" color="inherit" disabled={activeTab.uploadedFiles.length === 0} onClick={() => resetTab()} startIcon={<RestartAltIcon />}>清除此分頁</Button>
          {lastCycleSave && <Button variant="outlined" disabled={workBusy} startIcon={isExporting ? <CircularProgress size={16} /> : <DownloadIcon />} onClick={() => void handleDownloadExcel()}>{isExporting ? 'Exporting...' : 'Download Excel'}</Button>}
        </Box>
        <WireJobStatus owner={wearJobOwner(activeTabId)} />
      </Paper>

      {lastCycleSave && (
        <Alert severity="success" role="status">
          Cycle saved: {lastCycleSave.lineGroup} {lastCycleSave.cycleDate}
        </Alert>
      )}

      {cyclePreview ? (
        <Stack spacing={2} sx={{ mt: 3 }}>
          <Paper variant="outlined" sx={{ p: 2 }}>
            {cyclePreview.sourceContexts?.map((context, index) => <Box key={`${context.filename}-${index}`} sx={{ mb: 1 }}><Typography variant="subtitle2" sx={{ overflowWrap: 'anywhere' }}>{context.filename}</Typography><Typography variant="body2" color="text.secondary">{[context.line, context.branch, context.track, context.from_m != null && context.to_m != null ? `${context.from_m}–${context.to_m} m` : '', context.acquisition_date ?? context.acquisition_date_from].filter(Boolean).join(' · ')}</Typography></Box>)}
            <WearCycleStatusPanel preview={cyclePreview} onAcceptConflict={(id) => void acceptConflict(id)} onSave={handleSaveWearRecords} isSaving={workBusy} />
          </Paper>
          <Paper variant="outlined" sx={{ p: 2 }}>
            <WearAnalysisCharts rows={cyclePreview.records} />
          </Paper>
          <Paper variant="outlined" sx={{ p: 2, flexGrow: 1 }}>
          <WearResultTable
            rows={cyclePreview.records}
          />
          </Paper>
        </Stack>
      ) : showEmptySuccess ? (
        <Paper variant="outlined" sx={{ mt: 3, p: 4 }}>
          <Alert severity="info">
            <Typography variant="body1">
              No wear records were found after filtering.
            </Typography>
            <Typography variant="body2" sx={{ mt: 0.5 }}>
              The calculation completed successfully with 0 result.
            </Typography>
          </Alert>
        </Paper>
      ) : null}
    </>
  );

  return (
    <Box sx={scrollablePageSx}>
      <WearFeatureToolbar activeTab={featureTab} onTabChange={handleFeatureTabChange} onOpenAlgorithm={() => setAlgoOpen(true)} />
      <Box hidden={featureTab !== 'analysis'}>
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center" sx={{ mb: 2 }}>
          <Button variant="outlined" startIcon={<AddIcon />} onClick={addTab} disabled={tabs.length >= 6}>新增計算分頁</Button>
          <Typography variant="caption" color="text.secondary">{tabs.length}／6 個獨立分頁</Typography>
          {tabs.length > 1 && <Tooltip title="清除所有計算分頁"><IconButton aria-label="Reset all upload sessions" color="error" onClick={resetAll}><DeleteSweepIcon fontSize="small" /></IconButton></Tooltip>}
        </Stack>
        {tabs.length > 1 && <Tabs aria-label="計算分頁" value={activeTabId} onChange={(_, value) => setActiveTab(value)} variant="scrollable" scrollButtons="auto" sx={{ mb: 2, borderBottom: 1, borderColor: 'divider', minWidth: 0 }}>
          {tabs.map(tab => <Tab key={tab.id} value={tab.id} label={<Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>{tab.label}<IconButton aria-label={`關閉 ${tab.label}`} size="small" component="span" onClick={event => { event.stopPropagation(); closeTab(tab.id); }} sx={{ p: 0.25 }}><CloseIcon sx={{ fontSize: 14 }} /></IconButton></Box>} />)}
        </Tabs>}
        {renderAnalysis()}
      </Box>
      {featureTab === 'records' && <WearRecordsPanel />}
      {featureTab === 'dashboard' && <WearDashboardPanel />}
      {featureTab === 'projection' && <WearProjectionPanel />}
      {featureTab === 'remaining-life' && <RemainingLifePanel />}
      <Dialog open={Boolean(pendingFeatureTab)} onClose={() => setPendingFeatureTab(null)} aria-labelledby="wear-navigation-guard-title">
        <DialogTitle id="wear-navigation-guard-title">Unsaved wire wear changes</DialogTitle>
        <DialogContent>
          <Typography variant="body2">Save or discard the pending record changes before leaving this tab.</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPendingFeatureTab(null)}>Cancel</Button>
          <Button color="warning" onClick={handleGuardDiscard}>Discard</Button>
          <Button variant="contained" onClick={() => void handleGuardSave()} disabled={recordsAreSaving}>
            {recordsAreSaving ? 'Saving...' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog open={Boolean(duplicateConflict)} onClose={clearDuplicateConflict}>
        <DialogTitle>Wire wear records already exist</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {duplicateConflict?.duplicate_count ?? 0} record(s) match this cycle. Overwrite them to update the saved database.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={clearDuplicateConflict}>Cancel</Button>
          <Button variant="contained" color="warning" onClick={handleSaveWearRecords}>Overwrite</Button>
        </DialogActions>
      </Dialog>
      <WearAlgorithmDialog open={algoOpen} onClose={() => setAlgoOpen(false)} />
    </Box>
  );
};

export default LegacyWearCalculatorView;

