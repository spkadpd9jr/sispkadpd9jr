import React from 'react';
import { groupBoardItemsIntoTiers, type BoardStructureItem } from '../../shared/orgHierarchy';

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'SP';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

function BoardAvatar({
  item,
  sizeClass,
  fallbackClass,
}: {
  item: BoardStructureItem;
  sizeClass: string;
  fallbackClass: string;
}) {
  if (item.avatarDataUrl) {
    return (
      <img
        src={item.avatarDataUrl}
        alt={`Foto ${item.displayName}`}
        className={`mx-auto rounded-full object-cover shadow-sm ring-2 ring-white border border-slate-200 bg-slate-100 ${sizeClass}`}
      />
    );
  }
  return (
    <div
      className={`mx-auto rounded-full font-serif font-semibold flex items-center justify-center ${sizeClass} ${fallbackClass}`}
    >
      {getInitials(item.displayName)}
    </div>
  );
}

export function BoardHierarchyTree({
  items,
  emptyMessage,
}: {
  items: BoardStructureItem[];
  emptyMessage: string;
}) {
  if (items.length === 0) {
    return (
      <div className="border border-slate-200 bg-white rounded-xl p-8 text-center text-sm text-slate-600">
        {emptyMessage}
      </div>
    );
  }

  const { ketua, wakilKetua, sekretarisBendahara, pengurus } = groupBoardItemsIntoTiers(items);

  return (
    <div className="space-y-0">
      {/* Tier 1: Ketua */}
      {ketua.length > 0 && (
        <div className="flex flex-col items-center">
          <div className="w-full flex flex-wrap justify-center gap-5">
            {ketua.map((item) => (
              <div
                key={item.id}
                className="w-full max-w-sm border border-[#182B59]/20 bg-white rounded-xl p-6 text-center shadow-sm hover:shadow-md transition-shadow relative overflow-hidden"
              >
                <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-[#0B1633] via-[#182B59] to-[#D97706]" />
                <BoardAvatar
                  item={item}
                  sizeClass="mb-3 h-16 w-16 text-lg"
                  fallbackClass="bg-[#182B59] text-white shadow-sm"
                />
                <p className="text-xs font-semibold text-[#182B59] tracking-wide">
                  {item.positionTitle}
                </p>
                <h3 className="font-serif text-xl font-semibold text-[#0F172A] mt-1">
                  {item.displayName}
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  {item.periodName}
                  {item.isDummy ? ' · Contoh Demonstrasi' : ''}
                </p>
              </div>
            ))}
          </div>
          {(wakilKetua.length > 0 || sekretarisBendahara.length > 0 || pengurus.length > 0) && (
            <div className="w-px h-7 bg-slate-300" aria-hidden="true" />
          )}
        </div>
      )}

      {/* Tier 2: Wakil Ketua */}
      {wakilKetua.length > 0 && (
        <div className="flex flex-col items-center">
          {ketua.length > 0 && wakilKetua.length > 1 && (
            <div
              className={`hidden sm:block h-px bg-slate-300 mb-5 ${
                wakilKetua.length === 2 ? 'w-1/2 max-w-md' : 'w-2/3 max-w-2xl'
              }`}
              aria-hidden="true"
            />
          )}
          <div className="w-full flex flex-wrap justify-center gap-4 max-w-4xl mx-auto">
            {wakilKetua.map((item) => (
              <div
                key={item.id}
                className="w-full sm:w-64 lg:w-72 border border-slate-200 bg-white rounded-xl p-5 text-center shadow-2xs hover:shadow-md transition-shadow relative overflow-hidden"
              >
                <div className="absolute top-0 inset-x-0 h-1 bg-[#1D4ED8]" />
                <BoardAvatar
                  item={item}
                  sizeClass="mb-2.5 h-14 w-14 text-sm"
                  fallbackClass="bg-[#1D4ED8]/10 text-[#1D4ED8]"
                />
                <p className="text-xs font-semibold text-[#1D4ED8] tracking-wide">
                  {item.positionTitle}
                </p>
                <h3 className="font-serif text-base font-semibold text-[#0F172A] mt-0.5">
                  {item.displayName}
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  {item.periodName}
                  {item.isDummy ? ' · Contoh Demonstrasi' : ''}
                </p>
              </div>
            ))}
          </div>
          {(sekretarisBendahara.length > 0 || pengurus.length > 0) && (
            <div className="w-px h-7 bg-slate-300" aria-hidden="true" />
          )}
        </div>
      )}

      {/* Tier 3: Sekretaris & Bendahara */}
      {sekretarisBendahara.length > 0 && (
        <div className="flex flex-col items-center">
          {(ketua.length > 0 || wakilKetua.length > 0) && sekretarisBendahara.length > 1 && (
            <div
              className={`hidden sm:block h-px bg-slate-300 mb-5 ${
                sekretarisBendahara.length === 2 ? 'w-1/2 max-w-md' : 'w-2/3 max-w-2xl'
              }`}
              aria-hidden="true"
            />
          )}
          <div className="w-full flex flex-wrap justify-center gap-4 max-w-4xl mx-auto">
            {sekretarisBendahara.map((item) => (
              <div
                key={item.id}
                className="w-full sm:w-64 lg:w-72 border border-slate-200 bg-white rounded-xl p-5 text-center shadow-2xs hover:shadow-md transition-shadow relative overflow-hidden"
              >
                <div className="absolute top-0 inset-x-0 h-1 bg-[#0284C7]" />
                <BoardAvatar
                  item={item}
                  sizeClass="mb-2.5 h-12 w-12 text-sm"
                  fallbackClass="bg-[#0284C7]/10 text-[#0284C7]"
                />
                <p className="text-xs font-semibold text-[#0284C7] tracking-wide">
                  {item.positionTitle}
                </p>
                <h3 className="font-serif text-base font-semibold text-[#0F172A] mt-0.5">
                  {item.displayName}
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  {item.periodName}
                  {item.isDummy ? ' · Contoh Demonstrasi' : ''}
                </p>
              </div>
            ))}
          </div>
          {pengurus.length > 0 && (
            <div className="w-px h-7 bg-slate-300" aria-hidden="true" />
          )}
        </div>
      )}

      {/* Tier 4: Pengurus */}
      {pengurus.length > 0 && (
        <div className="flex flex-col items-center">
          {(ketua.length > 0 || wakilKetua.length > 0 || sekretarisBendahara.length > 0) &&
            pengurus.length > 1 && (
              <div
                className={`hidden sm:block h-px bg-slate-300 mb-5 ${
                  pengurus.length === 2 ? 'w-1/2 max-w-md' : 'w-3/4 max-w-3xl'
                }`}
                aria-hidden="true"
              />
            )}
          <div className="w-full flex flex-wrap justify-center gap-4">
            {pengurus.map((item) => (
              <div
                key={item.id}
                className="w-full sm:w-64 lg:w-72 border border-slate-200 bg-white rounded-xl p-5 text-center shadow-2xs hover:shadow-md transition-shadow relative overflow-hidden"
              >
                <div className="absolute top-0 inset-x-0 h-1 bg-[#D97706]" />
                <BoardAvatar
                  item={item}
                  sizeClass="mb-2.5 h-12 w-12 text-xs"
                  fallbackClass="bg-amber-50 text-[#B45309]"
                />
                <p className="text-xs font-semibold text-[#B45309] tracking-wide">
                  {item.positionTitle}
                </p>
                <h3 className="font-serif text-base font-semibold text-[#0F172A] mt-0.5">
                  {item.displayName}
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  {item.periodName}
                  {item.isDummy ? ' · Contoh Demonstrasi' : ''}
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
