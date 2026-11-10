import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import WearAlgorithmDialog from '../WearAlgorithmDialog';

describe('WearAlgorithmDialog', () => {
  it('以繁體中文顯示輸入、判斷及保存的實際操作流程', () => {
    render(<WearAlgorithmDialog open onClose={() => {}} />);

    expect(screen.getByRole('dialog', { name: '線耗計算邏輯' })).toBeInTheDocument();
    expect(screen.getByText('開始前先確認')).toBeInTheDocument();
    expect(screen.getByText('系統如何判斷')).toBeInTheDocument();
    expect(screen.getByText('結果如何保存')).toBeInTheDocument();
    expect(screen.getByText(/系統先辨識上載檔案.*Section、Track 及原始 Chainage/)).toBeInTheDocument();
    expect(screen.getByText(/strict Section 確認為真正缺口/)).toBeInTheDocument();
    expect(screen.getByText(/同 Line、Track、原始 Chainage/)).toBeInTheDocument();
    expect(screen.getByRole('table', { name: '張力段範圍決策表' })).toBeInTheDocument();
    expect(screen.getByText(/canonical Track 是 `Siding`/)).toBeInTheDocument();
    expect(screen.getByText(/preview_digest 仍匹配/)).toBeInTheDocument();
    expect(screen.getByText(/保存失敗時，待處理內容會保留/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '關閉線耗計算邏輯' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '關閉' })).toBeInTheDocument();
    expect(screen.getByAltText('Wear calculation algorithm flow')).toBeInTheDocument();
    expect(screen.getByText(/EAL／TML／LMC 沿用報表計算流程/)).toHaveTextContent('TKL／TKS 不能套用 EAL／TML 配置');
    expect(screen.getByText(/TOV640 報表流程使用 ChartData/)).toHaveTextContent('每個有效里程代表值等權計算');
    expect(screen.queryByText(/不能當作完整 raw 樣本平均/)).not.toBeInTheDocument();
    expect(screen.getByText(/所有路線均沿用 TOV640 EAL／TML/)).toHaveTextContent('原始厚度 13.2 mm、半徑 6.6 mm、截面積 120 mm²');
    expect(screen.getByText(/所有路線均沿用 TOV640 EAL／TML/)).toHaveTextContent('TOV1050 報表計算讓重疊量測點同時計入各命中 TL');
    expect(screen.getByText(/所有路線均沿用 TOV640 EAL／TML/)).toHaveTextContent('現行 EAL／TML 仍沿用既有 primary TL 解析流程');
  });
});
