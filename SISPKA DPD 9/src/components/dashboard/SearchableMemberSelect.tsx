import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { getMemberDisplayCode } from '../../shared/memberCode';

export interface SelectableMemberOption {
  id: number;
  full_name: string;
  internal_code: string;
  official_number_placeholder: string | null;
  unit_name?: string;
}

interface SearchableMemberSelectProps {
  id?: string;
  members: SelectableMemberOption[];
  value: number;
  onChange: (memberId: number) => void;
  ariaLabel?: string;
  placeholder?: string;
  allowEmpty?: boolean;
  emptyLabel?: string;
}

export function SearchableMemberSelect({
  id,
  members,
  value,
  onChange,
  ariaLabel = 'Pilih anggota penugasan',
  placeholder = 'Pilih anggota...',
  allowEmpty = false,
  emptyLabel = 'Tidak ditautkan ke profil anggota',
}: SearchableMemberSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Always sort alphabetically by full_name regardless of insertion order
  const sortedMembers = useMemo(() => {
    return [...members].sort((a, b) =>
      a.full_name.localeCompare(b.full_name, 'id', { sensitivity: 'base' })
    );
  }, [members]);

  const selectedMember = useMemo(
    () => (value > 0 ? sortedMembers.find((m) => m.id === value) || null : null),
    [sortedMembers, value]
  );

  const filteredMembers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sortedMembers;
    return sortedMembers.filter((m) => {
      const code = getMemberDisplayCode(m).toLowerCase();
      return (
        m.full_name.toLowerCase().includes(q) ||
        code.includes(q) ||
        (m.internal_code || '').toLowerCase().includes(q) ||
        (m.official_number_placeholder || '').toLowerCase().includes(q)
      );
    });
  }, [sortedMembers, query]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handleOutsideClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  function handleSelect(memberId: number) {
    onChange(memberId);
    setOpen(false);
    setQuery('');
  }

  return (
    <div ref={containerRef} className="relative">
      <button
        id={id}
        type="button"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-sm bg-white border border-slate-300 rounded-md text-left hover:border-slate-400 focus:outline-none focus:ring-2 focus:ring-[#182B59]/20 focus:border-[#182B59]"
      >
        <span className={`truncate ${selectedMember ? 'text-slate-900' : 'text-slate-600'}`}>
          {selectedMember
            ? `${selectedMember.full_name} (${getMemberDisplayCode(selectedMember)})`
            : allowEmpty
              ? emptyLabel
              : placeholder}
        </span>
        <ChevronDown
          className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="absolute z-30 mt-1 w-full bg-white border border-slate-300 rounded-md shadow-lg overflow-hidden">
          <div className="p-2 border-b border-slate-200 bg-slate-50">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                type="text"
                aria-label="Cari nama atau NIPP anggota"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari nama atau NIPP..."
                className="w-full pl-8 pr-7 py-1.5 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-[#182B59] focus:border-[#182B59]"
              />
              {query && (
                <button
                  type="button"
                  aria-label="Bersihkan pencarian anggota"
                  onClick={() => setQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <p className="mt-1 px-0.5 text-[11px] text-slate-500">
              Diurutkan sesuai abjad (A–Z) · {filteredMembers.length} anggota
            </p>
          </div>

          <ul role="listbox" className="max-h-60 overflow-y-auto divide-y divide-slate-100">
            {allowEmpty && !query.trim() && (
              <li role="option" aria-selected={value === 0}>
                <button
                  type="button"
                  onClick={() => handleSelect(0)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors ${
                    value === 0
                      ? 'bg-[#182B59]/10 text-[#182B59] font-medium'
                      : 'hover:bg-slate-50 text-slate-600'
                  }`}
                >
                  <span className="truncate">{emptyLabel}</span>
                  {value === 0 && <Check className="w-3.5 h-3.5 text-[#182B59] shrink-0" />}
                </button>
              </li>
            )}
            {filteredMembers.length === 0 ? (
              <li className="px-3 py-4 text-xs text-center text-slate-500">
                Tidak ada anggota yang cocok dengan pencarian &quot;{query}&quot;.
              </li>
            ) : (
              filteredMembers.map((m) => {
                const isSelected = m.id === value;
                const displayCode = getMemberDisplayCode(m);
                return (
                  <li key={m.id} role="option" aria-selected={isSelected}>
                    <button
                      type="button"
                      onClick={() => handleSelect(m.id)}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors ${
                        isSelected
                          ? 'bg-[#182B59]/10 text-[#182B59] font-medium'
                          : 'hover:bg-slate-50 text-slate-800'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="truncate font-medium">{m.full_name}</div>
                        <div className="text-[11px] font-mono text-slate-500 truncate">
                          {displayCode}
                          {m.unit_name ? ` · ${m.unit_name}` : ''}
                        </div>
                      </div>
                      {isSelected && <Check className="w-3.5 h-3.5 text-[#182B59] shrink-0" />}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
