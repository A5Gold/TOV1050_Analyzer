import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';

import MainLayout from '../MainLayout';
import { BACKEND_HEALTH_URL, useBackendReadiness } from '../../../api/backendReadiness';

afterEach(() => vi.unstubAllGlobals());

it('shows the requested sidebar order and Wear Calculator label', () => {
  vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})));

  render(
    <MainLayout activeView="wear" onViewChange={vi.fn()}>
      <div>Content</div>
    </MainLayout>,
  );

  const labels = screen.getAllByRole('button')
    .map(button => button.textContent?.trim())
    .filter((label): label is string => Boolean(label));

  expect(labels).toEqual([
    'About',
    'Generate',
    'History',
    'Version Difference',
    'Records',
    'Wear Calculator',
    'Stagger',
    'Trends',
    'Settings',
  ]);
  expect(screen.queryByRole('button', { name: 'Upload' })).not.toBeInTheDocument();
});

it('provides backend readiness inside the view without a header status', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
  const BackendStatus = () => <span>{useBackendReadiness()}</span>;
  render(<MainLayout activeView="wear" onViewChange={vi.fn()}><BackendStatus /></MainLayout>);
  await screen.findByText('ready');
  expect(screen.queryByRole('status', { name: 'Backend connection' })).not.toBeInTheDocument();
  expect(fetch).toHaveBeenCalledWith(BACKEND_HEALTH_URL, expect.objectContaining({ signal: expect.any(AbortSignal) }));
});

it('closes the compact navigation with Escape and returns focus to the trigger', async () => {
  const user = userEvent.setup();
  vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({
    matches: true,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  render(<MainLayout activeView="wear" onViewChange={vi.fn()}><div>Content</div></MainLayout>);
  await user.click(screen.getByRole('button', { name: 'open drawer' }));
  await screen.findByRole('dialog', { name: 'Main menu' });
  expect(screen.getByRole('button', { name: 'Wear Calculator' })).toHaveFocus();
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog', { name: 'Main menu' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'open drawer' })).toHaveFocus();
});
