import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { FaTelegramPlane, FaTimes } from 'react-icons/fa';

export default function TelegramModal() {
  const [isOpen, setIsOpen] = useState(false);

  useEffect(() => {
    // Show popup after 3 seconds if not previously dismissed
    const isDismissed = localStorage.getItem('cinephile_tg_prompt_dismissed');
    if (!isDismissed) {
      const timer = setTimeout(() => {
        setIsOpen(true);
      }, 3000);
      return () => clearTimeout(timer);
    }
  }, []);

  const handleClose = () => {
    setIsOpen(false);
    localStorage.setItem('cinephile_tg_prompt_dismissed', 'true');
  };

  const handleJoin = () => {
    window.open('https://t.me/cinephiledev', '_blank', 'noopener,noreferrer');
    handleClose();
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[999999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-md">
          {/* Backdrop Click Dismiss */}
          <div className="absolute inset-0" onClick={handleClose} />
          
          <motion.div
            initial={{ opacity: 0, scale: 0.9, y: 20 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.9, y: 20 }}
            transition={{ duration: 0.3, ease: 'easeOut' }}
            className="relative w-full max-w-md bg-[#0d111a]/95 border border-white/[0.08] rounded-3xl p-6 shadow-2xl text-center overflow-hidden"
          >
            {/* Ambient Background Glow */}
            <div className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 w-48 h-48 bg-blue-500/10 rounded-full blur-[80px]" />
            
            {/* Close Button */}
            <button
              onClick={handleClose}
              className="absolute top-4 right-4 p-1.5 rounded-full bg-white/[0.04] border border-white/10 text-gray-400 hover:text-white hover:bg-white/[0.08] transition-all"
            >
              <FaTimes className="text-sm" />
            </button>

            {/* Telegram Icon */}
            <div className="mx-auto w-16 h-16 rounded-2xl bg-blue-500/10 border border-blue-500/20 flex items-center justify-center text-blue-400 text-3xl mb-4 mt-2">
              <FaTelegramPlane />
            </div>

            {/* Title */}
            <h2 className="text-white text-xl font-bold tracking-tight mb-2">Join Our Telegram</h2>

            {/* Description */}
            <p className="text-gray-400 text-xs sm:text-sm leading-relaxed mb-6">
              Stay updated with backup domains, new releases, and stream announcements. Join our official channel so you never lose access to Cinephile!
            </p>

            {/* Join Button */}
            <button
              onClick={handleJoin}
              className="w-full py-3.5 px-6 rounded-xl bg-gradient-to-r from-blue-500 to-indigo-600 hover:from-blue-600 hover:to-indigo-700 text-white font-bold text-sm tracking-wide shadow-lg shadow-blue-500/20 hover:shadow-blue-500/30 transition-all flex items-center justify-center gap-2 transform active:scale-[0.98]"
            >
              <FaTelegramPlane className="text-base" />
              Join @cinephiledev
            </button>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
