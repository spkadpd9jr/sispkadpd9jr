import React, { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { MapPin, X } from 'lucide-react';
import type { EditorialGalleryItem } from './mediaAssets';
import { EASE_PREMIUM } from './MotionPrimitives';

interface Props {
  item: EditorialGalleryItem | null;
  onClose: () => void;
}

export function PublicLightbox({ item, onClose }: Props) {
  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item, onClose]);

  return (
    <AnimatePresence>
      {item && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={item.title}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onClick={onClose}
          className="fixed inset-0 z-50 bg-[#0B1633]/90 backdrop-blur-sm p-4 sm:p-8 flex items-center justify-center"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 12 }}
            transition={{ duration: 0.25, ease: EASE_PREMIUM }}
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-4xl w-full bg-[#0F1E42] border border-white/15 rounded-xl overflow-hidden shadow-2xl"
          >
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup tampilan foto"
              className="absolute top-3 right-3 z-10 h-10 w-10 rounded-full bg-black/55 hover:bg-black/80 text-white flex items-center justify-center transition-colors focus-visible:outline-2 focus-visible:outline-white"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="bg-black flex items-center justify-center max-h-[68vh] overflow-hidden">
              <img
                src={item.src}
                alt={item.title}
                referrerPolicy="no-referrer"
                className="w-full max-h-[68vh] object-contain"
              />
            </div>

            <div className="p-5 sm:p-6 text-white space-y-1.5">
              <div className="flex flex-wrap items-center gap-2 text-xs text-sky-300">
                <span className="font-medium">{item.category}</span>
                {item.dateLabel && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{item.dateLabel}</span>
                  </>
                )}
                {item.location && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3 h-3" />
                      {item.location}
                    </span>
                  </>
                )}
              </div>
              <h3 className="font-serif text-xl font-semibold text-white">{item.title}</h3>
              <p className="text-sm text-slate-300 leading-relaxed">{item.caption}</p>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
