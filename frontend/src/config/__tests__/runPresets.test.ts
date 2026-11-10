import { describe, expect, it } from 'vitest';
import { RUN_PRESETS, TOV1050_RUN_PRESETS, TOV640_RUN_PRESETS, analysisContextForRun } from '../tov1050';

describe('packaged dual-system run list', () => {
  it('retains all rows and legal duplicate task codes with distinct identities', () => {
    expect(RUN_PRESETS).toHaveLength(47);
    expect(TOV640_RUN_PRESETS).toHaveLength(23);
    expect(TOV1050_RUN_PRESETS).toHaveLength(22);
    expect(new Set(RUN_PRESETS.map(run => run.id)).size).toBe(47);
    expect(TOV640_RUN_PRESETS.filter(run => run.taskCode === 'NS3').map(run => run.taskNo)).toEqual(['U2', 'RAC U']);
  });

  it('adapts corrected EAL DT and LMC to the legacy request context', () => {
    const down = TOV640_RUN_PRESETS.filter(run => run.line === 'EAL' && ['D1', 'D2', 'D3'].includes(run.taskNo));
    expect(down).toHaveLength(3);
    expect(down.every(run => run.track === 'DT' && analysisContextForRun(run).track === 'DN')).toBe(true);
    const lmc = TOV640_RUN_PRESETS.find(run => run.taskNo === 'LMC U')!;
    expect(analysisContextForRun(lmc)).toMatchObject({ line: 'EAL', section: 'LMC', track: 'UP' });
  });

  it('keeps TKS context distinct and SIL unsupported', () => {
    const tks = RUN_PRESETS.find(run => run.sourceLine === 'TKS' && run.taskNo === 'U2')!;
    expect(analysisContextForRun(tks)).toMatchObject({ line: 'TKL', section: 'TKS', track: 'UT' });
    const sil = RUN_PRESETS.filter(run => run.line === 'SIL');
    expect(sil).toHaveLength(2);
    expect(sil.every(run => !run.supported && run.unsupportedReason)).toBe(true);
  });
});
