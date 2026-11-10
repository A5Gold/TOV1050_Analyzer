import { beforeEach, describe, expect, it, vi } from 'vitest';
import apiClient from '../client';
import { runWireJob } from '../wireJobs';
import { exportTov1050WearCycle, exportTov1050WearPreview, previewTov1050Wear, saveTov1050Wear, type Tov1050WearPreview } from '../tov1050Wear';

vi.mock('../wireJobs', () => ({ runWireJob: vi.fn() }));
vi.mock('../client', () => ({ default: { post: vi.fn(), get: vi.fn() } }));

describe('TOV1050 wear report API', () => {
  beforeEach(() => { vi.clearAllMocks(); vi.mocked(runWireJob).mockResolvedValue({ records: [] }); });

  it('上載原檔與按相同順序的明確 context manifest', async () => {
    const file = new File(['full raw'], '20261105_TKL_DT_TKS.csv');
    await previewTov1050Wear([{ file, line: 'TKL', branch: 'TKS', track: 'DT', task_no: 'D2', acquisition_date: '2026-11-05' }], '2026-11-09');
    const [system, operation, form] = vi.mocked(runWireJob).mock.calls[0];
    expect([system, operation]).toEqual(['tov1050', 'preview']);
    expect((form as FormData).getAll('files')).toEqual([file]);
    expect(JSON.parse(String((form as FormData).get('manifest')))).toEqual([{ line: 'TKL', branch: 'TKS', track: 'DT', task_no: 'D2', acquisition_date: '2026-11-05' }]);
    expect((form as FormData).get('cycle_date')).toBe('2026-11-09');
  });

  it('保存時重傳 raw 及預覽 digest/version 供後端重建核對', async () => {
    const file = new File(['full raw'], 'TWL.csv');
    await saveTov1050Wear([{ file, line: 'TWL', branch: 'Mainline', track: 'UT', task_no: 'U1' }], '2026-11-09', { preview_digest: 'approved-digest', data_version: 4 } as Tov1050WearPreview);
    const [system, operation, form] = vi.mocked(runWireJob).mock.calls[0];
    expect([system, operation]).toEqual(['tov1050', 'save']);
    expect((form as FormData).get('files')).toBe(file);
    expect((form as FormData).get('preview_digest')).toBe('approved-digest');
    expect((form as FormData).get('expected_data_version')).toBe('4');
  });

  it('以 multipart 重建預覽 Excel，並依 cycle ID 匯出保存結果', async () => {
    const file = new File(['report'], 'TWL.xlsx');
    const blob = new Blob(['xlsx']);
    vi.mocked(runWireJob).mockResolvedValue(blob);
    vi.mocked(apiClient.get).mockResolvedValue({ data: blob });
    expect(await exportTov1050WearPreview([{ file, line: 'TWL', branch: 'Mainline', track: 'UT', task_no: 'U1' }], '2026-11-09', { preview_digest: 'approved-digest', data_version: 4 } as Tov1050WearPreview)).toBe(blob);
    expect(runWireJob).toHaveBeenCalledWith('tov1050', 'export', expect.any(FormData), undefined);
    const form = vi.mocked(runWireJob).mock.calls[0][2] as FormData;
    expect(form.get('preview_digest')).toBe('approved-digest');
    expect(form.get('expected_data_version')).toBe('4');
    expect(await exportTov1050WearCycle(7)).toBe(blob);
    expect(runWireJob).toHaveBeenLastCalledWith('tov1050', 'export_saved', expect.any(FormData), undefined);
    expect((vi.mocked(runWireJob).mock.calls[1][2] as FormData).get('cycle_id')).toBe('7');
  });
});
