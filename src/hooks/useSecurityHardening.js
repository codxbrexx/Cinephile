import { useEffect } from 'react';

/**
 * Hook to enforce client-side security hardening.
 * - Disables context-menu (right-click)
 * - Disables inspect shortcuts (F12, Ctrl+Shift+I/J/C, Ctrl+U)
 * - Detects open DevTools using window outer/inner dimension delta
 * - Runs a debugger statement trap to freeze JS if inspector is open
 * - Broadcasts window.dispatchEvent(new CustomEvent('devtools-toggle', { detail: { open: ... } }))
 * - Performs random decoy fetch calls to obfuscate the network tab
 * - Emits a console warning to users
 */
export function useSecurityHardening() {
  useEffect(() => {
    // 1. Console Warning Message
    console.clear();
    console.log(
      '%c⚠️ WARNING! %cThis is a developer feature. Pasting anything here could expose your account to security risks.',
      'color: red; font-size: 24px; font-weight: bold; text-shadow: 1px 1px 0px black;',
      'color: white; font-size: 14px;'
    );

    // 2. Disable context menu
    const handleContextMenu = (e) => e.preventDefault();
    document.addEventListener('contextmenu', handleContextMenu);

    // 3. Disable global image dragging
    const handleDragStart = (e) => {
      if (e.target.tagName === 'IMG') {
        e.preventDefault();
      }
    };
    document.addEventListener('dragstart', handleDragStart);

    // 4. Disable hotkeys (F12, Ctrl+Shift+I/C/J, Ctrl+U, Ctrl+C, Ctrl+A, Ctrl+S, Ctrl+P, Ctrl+X)
    const handleKeyDown = (e) => {
      const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
      const cmdOrCtrl = isMac ? e.metaKey : e.ctrlKey;

      // F12
      if (e.keyCode === 123) {
        e.preventDefault();
        return false;
      }
      // Ctrl+Shift+I / J / C
      if (e.ctrlKey && e.shiftKey && (e.keyCode === 73 || e.keyCode === 74 || e.keyCode === 67)) {
        e.preventDefault();
        return false;
      }
      // Ctrl+U (view source)
      if (e.ctrlKey && e.keyCode === 85) {
        e.preventDefault();
        return false;
      }
      // Copy (Ctrl+C / Cmd+C)
      if (cmdOrCtrl && e.keyCode === 67) {
        e.preventDefault();
        return false;
      }
      // Cut (Ctrl+X / Cmd+X)
      if (cmdOrCtrl && e.keyCode === 88) {
        e.preventDefault();
        return false;
      }
      // Select All (Ctrl+A / Cmd+A)
      if (cmdOrCtrl && e.keyCode === 65) {
        e.preventDefault();
        return false;
      }
      // Save Page (Ctrl+S / Cmd+S)
      if (cmdOrCtrl && e.keyCode === 83) {
        e.preventDefault();
        return false;
      }
      // Print Page (Ctrl+P / Cmd+P)
      if (cmdOrCtrl && e.keyCode === 80) {
        e.preventDefault();
        return false;
      }
    };
    document.addEventListener('keydown', handleKeyDown);

    // 5. DevTools Detection & Overlay
    let isDevToolsOpen = false;
    let trapIntervalId = null;
    const overlayId = 'devtools-security-overlay';

    const toggleOverlay = (show) => {
      let overlay = document.getElementById(overlayId);
      if (show) {
        if (!overlay) {
          overlay = document.createElement('div');
          overlay.id = overlayId;
          overlay.style.position = 'fixed';
          overlay.style.top = '0';
          overlay.style.left = '0';
          overlay.style.width = '100vw';
          overlay.style.height = '100vh';
          overlay.style.backgroundColor = 'rgba(4, 5, 7, 0.95)';
          overlay.style.backdropFilter = 'blur(24px)';
          overlay.style.zIndex = '9999999';
          overlay.style.display = 'flex';
          overlay.style.flexDirection = 'column';
          overlay.style.alignItems = 'center';
          overlay.style.justifyContent = 'center';
          overlay.style.color = '#ffffff';
          overlay.style.fontFamily = 'system-ui, -apple-system, sans-serif';
          overlay.style.padding = '24px';
          overlay.style.textAlign = 'center';
          overlay.style.userSelect = 'none';
          overlay.style.webkitUserSelect = 'none';
          overlay.innerHTML = `
            <div style="max-width: 460px; border: 1px solid rgba(255,255,255,0.08); padding: 48px 32px; border-radius: 28px; background: rgba(255,255,255,0.02); box-shadow: 0 24px 60px rgba(0,0,0,0.8); display: flex; flex-direction: column; align-items: center; gap: 20px;">
              <div style="width: 64px; height: 64px; border-radius: 20px; background: rgba(239, 68, 68, 0.1); border: 1.5px solid rgba(239, 68, 68, 0.2); display: flex; align-items: center; justify-content: center; color: #ef4444; font-size: 32px; box-shadow: 0 0 20px rgba(239, 68, 68, 0.15); animation: pulse 2s infinite;">⚠️</div>
              <h2 style="font-size: 22px; font-weight: 800; color: #ef4444; letter-spacing: -0.5px; margin: 0;">Developer Tools Active</h2>
              <p style="font-size: 13px; line-height: 1.6; color: #a1a1aa; margin: 0;">For copyright and stream security enforcement, page access and video playback are suspended. Please close your browser developer tools to resume using Cinephile.</p>
            </div>
            <style>
              @keyframes pulse {
                0%, 100% { transform: scale(1); opacity: 1; }
                50% { transform: scale(1.05); opacity: 0.8; }
              }
            </style>
          `;
          document.body.appendChild(overlay);
          document.body.style.overflow = 'hidden';
        }
      } else {
        if (overlay) {
          overlay.remove();
          document.body.style.overflow = '';
        }
      }
    };

    const isLocalHost = (host) => {
      return (
        host === 'localhost' ||
        host === '127.0.0.1' ||
        host === '::1' ||
        host.startsWith('192.168.') ||
        host.startsWith('10.') ||
        host.startsWith('172.16.') ||
        host.startsWith('172.17.') ||
        host.startsWith('172.18.') ||
        host.startsWith('172.19.') ||
        host.startsWith('172.20.') ||
        host.startsWith('172.21.') ||
        host.startsWith('172.22.') ||
        host.startsWith('172.23.') ||
        host.startsWith('172.24.') ||
        host.startsWith('172.25.') ||
        host.startsWith('172.26.') ||
        host.startsWith('172.27.') ||
        host.startsWith('172.28.') ||
        host.startsWith('172.29.') ||
        host.startsWith('172.30.') ||
        host.startsWith('172.31.')
      );
    };

    const isLocal = (
      import.meta.env.DEV ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1' ||
      window.location.hostname === '::1' ||
      window.location.hostname.endsWith('.local') ||
      isLocalHost(window.location.hostname)
    );

    const detectDevTools = () => {
      if (isLocal) return;

      // Check for standard headless properties
      const isHeadless = navigator.webdriver || 
                         !navigator.languages || 
                         navigator.languages.length === 0;

      if (isHeadless) {
        toggleOverlay(true);
        return;
      }

      // 2. High-precision, zoom-resistant DevTools detection
      const widthDiff = window.outerWidth - window.innerWidth;
      const heightDiff = window.outerHeight - window.innerHeight;
      
      // Calculate ratio vs devicePixelRatio to filter out page zoom false positives
      const widthRatio = window.outerWidth / window.innerWidth;
      const isWidthZoomOnly = Math.abs(widthRatio - window.devicePixelRatio) < 0.15;

      // Devtools is docked to side if width difference is large AND it's not a standard page zoom
      const isDockedSide = widthDiff > 200 && !isWidthZoomOnly;
      
      // Devtools is docked to bottom if height difference is extremely large (standard browser chrome is < 200px)
      const isDockedBottom = heightDiff > 285;

      const currentlyOpen = isDockedSide || isDockedBottom;

      if (currentlyOpen !== isDevToolsOpen) {
        isDevToolsOpen = currentlyOpen;
        toggleOverlay(currentlyOpen);
        window.dispatchEvent(
          new CustomEvent('devtools-toggle', { detail: { open: currentlyOpen } })
        );
      }
    };

    // Throttled resize listener to prevent layout thrashing
    let resizeTimeout = null;
    const handleResize = () => {
      if (resizeTimeout === null) {
        resizeTimeout = setTimeout(() => {
          resizeTimeout = null;
          detectDevTools();
        }, 150);
      }
    };

    window.addEventListener('resize', handleResize);
    detectDevTools();

    // Debugger Statement Loop (runs unconditionally in production, freezes execution if devtools is open)
    const runDebuggerTrap = () => {
      if (isLocal) return;
      try {
        (function() {}).constructor('debugger')();
      } catch (e) {}
    };

    trapIntervalId = setInterval(runDebuggerTrap, 2000);

    return () => {
      document.removeEventListener('contextmenu', handleContextMenu);
      document.removeEventListener('dragstart', handleDragStart);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
      if (resizeTimeout !== null) {
        clearTimeout(resizeTimeout);
      }
      clearInterval(trapIntervalId);
      const overlay = document.getElementById(overlayId);
      if (overlay) overlay.remove();
      document.body.style.overflow = '';
    };
  }, []);
}
