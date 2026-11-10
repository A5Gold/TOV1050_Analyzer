import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import WearCycleStatusPanel from '../WearCycleStatusPanel';
import type { WearCyclePreview } from '../../../types/api';

const preview: WearCyclePreview = {
  lineGroup: 'EAL', cycleDate: '2026-05-28', records: [],
  segments: [{ segmentName: 'U1', isPresent: true, coveragePercentage: 50, diagnosticGaps: ['H02'], sourceFileNames: ['u1.xlsx'], uploadedRanges: [{ fromM: 100, toM: 110 }], expectedTensionLengths: ['H01', 'H02'], detectedTensionLengths: ['H01'], missingTensionLengths: ['H02'] }],
  conflicts: [{ conflictId: 'conflict-28', measurementIdentity: 'm-1', sourceValues: [['a.xlsx', 10.2], ['b.xlsx', 9.9]], selectedWearMin: 9.9, isAccepted: false, acceptedAt: null }],
  unresolved: [], blockingReasons: ['Accept conflicts'], canSave: false, previewDigest: 'digest', expectedDataVersion: 4,
};

it('shows coverage and requires explicit conflict acceptance', async () => {
  const onAcceptConflict = vi.fn();
  render(<WearCycleStatusPanel preview={preview} onAcceptConflict={onAcceptConflict} onSave={vi.fn()} />);
  expect(screen.getByText(/100–110 m；已取得 1／2 個 TL/)).toBeInTheDocument();
  expect(screen.getByText(/上傳里程範圍內缺少 TL：H02/)).toBeInTheDocument();
  expect(screen.getByText(/u1\.xlsx/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /save records/i })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: /accept lower value/i }));
  expect(onAcceptConflict).toHaveBeenCalledWith('conflict-28');
});

it('does not warn about unuploaded segments and allows valid partial records to be saved', async () => {
  const onSave = vi.fn();
  render(
    <WearCycleStatusPanel
      preview={{
        ...preview,
        segments: [{ segmentName: 'D2', isPresent: false, coveragePercentage: 0, diagnosticGaps: [], sourceFileNames: [] }],
        conflicts: [],
        blockingReasons: ['segment_missing'],
        canSave: true,
      }}
      onAcceptConflict={vi.fn()}
      onSave={onSave}
    />,
  );

  expect(screen.queryByText(/Some expected segments are missing/i)).not.toBeInTheDocument();
  expect(screen.queryByText(/上傳里程範圍內缺少 TL/)).not.toBeInTheDocument();
  expect(screen.queryByText('D2')).not.toBeInTheDocument();
  expect(screen.queryByText('segment_missing')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: /save records/i }));
  expect(onSave).toHaveBeenCalledTimes(1);
});

it('retains uploaded ranges with no valid TL denominator without inventing missing TLs', () => {
  render(<WearCycleStatusPanel preview={{ ...preview, conflicts: [], blockingReasons: [], segments: [{
    segmentName: 'Mainline UP', isPresent: false, sourceFileNames: ['outside.xlsx'], uploadedRanges: [{ fromM: 500, toM: 600 }],
    coveragePercentage: 0, diagnosticGaps: ['metadata_denominator_empty'], expectedTensionLengths: [], missingTensionLengths: [],
  }] }} onAcceptConflict={vi.fn()} onSave={vi.fn()} />);
  expect(screen.getByText('outside.xlsx')).toBeInTheDocument();
  expect(screen.getByText(/500–600 m；無可比較的預期 TL/)).toBeInTheDocument();
  expect(screen.queryByText(/上傳里程範圍內缺少 TL/)).not.toBeInTheDocument();
});

it('shows missing TLs when a source has chainage but no valid wear values', () => {
  render(<WearCycleStatusPanel preview={{ ...preview, conflicts: [], blockingReasons: [], segments: [{
    segmentName: 'Mainline UP', isPresent: false, sourceFileNames: ['invalid-wear.xlsx'], uploadedRanges: [{ fromM: 100, toM: 110 }],
    coveragePercentage: 0, diagnosticGaps: ['H01'], expectedTensionLengths: ['H01'], detectedTensionLengths: [], missingTensionLengths: ['H01'],
  }] }} onAcceptConflict={vi.fn()} onSave={vi.fn()} />);
  expect(screen.getByText(/100–110 m；已取得 0／1 個 TL/)).toBeInTheDocument();
  expect(screen.getByText(/上傳里程範圍內缺少 TL：H01/)).toBeInTheDocument();
});
