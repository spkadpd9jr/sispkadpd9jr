import React from 'react';
import { formatRupiah } from '../../lib/format';

interface Props {
  totalIncome: number;
  totalExpense: number;
  balance: number;
}

export function PublicFinanceChart({ totalIncome, totalExpense, balance }: Props) {
  const maxVal = Math.max(totalIncome, totalExpense, Math.abs(balance), 1);
  const bars = [
    {
      label: 'Pemasukan',
      value: totalIncome,
      pct: Math.max(4, Math.round((totalIncome / maxVal) * 100)),
      color: 'bg-[#0284C7]',
      textColor: 'text-[#0284C7]',
    },
    {
      label: 'Pengeluaran',
      value: totalExpense,
      pct: Math.max(4, Math.round((totalExpense / maxVal) * 100)),
      color: 'bg-[#D97706]',
      textColor: 'text-[#B45309]',
    },
    {
      label: 'Saldo Bersih',
      value: balance,
      pct: Math.max(4, Math.round((Math.abs(balance) / maxVal) * 100)),
      color: balance >= 0 ? 'bg-[#182B59]' : 'bg-red-600',
      textColor: balance >= 0 ? 'text-[#182B59]' : 'text-red-700',
    },
  ];

  return (
    <div className="space-y-4" aria-label="Grafik perbandingan keuangan publik">
      {bars.map((bar) => (
        <div key={bar.label} className="space-y-1.5">
          <div className="flex items-baseline justify-between gap-3 text-sm">
            <span className="font-medium text-slate-700">{bar.label}</span>
            <span className={`font-mono font-semibold tabular-nums ${bar.textColor}`}>
              {formatRupiah(bar.value)}
            </span>
          </div>
          <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-700 ease-out ${bar.color}`}
              style={{ width: `${bar.value === 0 ? 0 : bar.pct}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}
