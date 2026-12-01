import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import userEvent from '@testing-library/user-event';

import App from '../App';

vi.mock('../components/Layout/MainLayout', () => ({
  __esModule: true,
  default: ({ children, activeView, onViewChange, sidebarReady }: { children: React.ReactNode; activeView: string; onViewChange: (view: string) => void; sidebarReady: boolean }) => (
    <div data-testid="main-layout" data-active-view={activeView}>
      <button type="button" disabled={!sidebarReady} onClick={() => onViewChange('version-difference')}>Open Version Difference</button>
      <button type="button" disabled={!sidebarReady} onClick={() => onViewChange('wear')}>Open Wear Calculator</button>
      {children}
    </div>
  ),
}));

vi.mock('../views/ExceptionGeneratorView', () => ({
  __esModule: true,
  default: () => <div>Exception Generator View</div>,
}));

vi.mock('../views/HistoryCompareView', () => ({
  __esModule: true,
  default: () => <div>History Compare View</div>,
}));

vi.mock('../views/DatabaseRecordView', () => ({
  __esModule: true,
  default: () => <div>Database Record View</div>,
}));

vi.mock('../views/MetadataEditorView', () => ({
  __esModule: true,
  default: () => <div>Metadata Editor View</div>,
}));

vi.mock('../views/WearCalculatorView', () => ({
  __esModule: true,
  default: () => <div>Wear Calculator View</div>,
}));

vi.mock('../views/TrendAnalyzerView', () => ({
  __esModule: true,
  default: () => <div>Trend Analyzer View</div>,
}));

vi.mock('../views/CalculationView', () => ({
  __esModule: true,
  default: () => <div>Calculation View</div>,
}));

vi.mock('../views/AboutView', () => ({
  __esModule: true,
  default: () => <div>About Visual Guide View</div>,
}));

vi.mock('../views/VersionDifferenceView', () => ({
  __esModule: true,
  default: () => <div>Version Difference View</div>,
}));

describe('App', () => {
  it('shows About first and preloads the sidebar before navigation becomes available', async () => {
    render(<App />);

    expect(screen.getByText('About Visual Guide View')).toBeInTheDocument();
    expect(screen.getByTestId('main-layout')).toHaveAttribute('data-active-view', 'about');
    expect(screen.getByRole('button', { name: 'Open Wear Calculator' })).toBeDisabled();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open Wear Calculator' })).toBeEnabled());
    expect(screen.queryByText('Wear Calculator View')).not.toBeInTheDocument();
  });

  it('opens the independent Version Difference module', async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open Version Difference' })).toBeEnabled());

    await user.click(screen.getByRole('button', { name: 'Open Version Difference' }));

    expect(await screen.findByText('Version Difference View')).toBeInTheDocument();
    expect(screen.getByTestId('main-layout')).toHaveAttribute('data-active-view', 'version-difference');
  });

  it('keeps the same Wear Calculator mounted when switching modules', async () => {
    const user = userEvent.setup();
    render(<App />);

    expect(screen.queryByText('Wear Calculator View')).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Open Wear Calculator' })).toBeEnabled());
    await user.click(screen.getByRole('button', { name: 'Open Wear Calculator' }));
    const workbench = await screen.findByText('Wear Calculator View');
    await user.click(screen.getByRole('button', { name: 'Open Version Difference' }));
    expect(workbench).toBeInTheDocument();
    expect(workbench).not.toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Open Wear Calculator' }));
    expect(screen.getByText('Wear Calculator View')).toBe(workbench);
    expect(workbench).toBeVisible();
  });
});
