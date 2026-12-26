interface WebkitDocument extends Document {
  readonly webkitFullscreenEnabled?: boolean;
  readonly webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
}

interface WebkitElement extends HTMLElement {
  webkitRequestFullscreen?: () => Promise<void> | void;
}

interface LockableScreenOrientation extends ScreenOrientation {
  lock?: (orientation: 'landscape' | 'portrait') => Promise<void>;
}

export function isTouchDevice(): boolean {
  return 'ontouchstart' in window || navigator.maxTouchPoints > 0;
}

export function isFullscreenSupported(): boolean {
  const doc = document as WebkitDocument;
  const el = document.documentElement as WebkitElement;
  return Boolean(
    (doc.fullscreenEnabled && typeof el.requestFullscreen === 'function') ||
    (doc.webkitFullscreenEnabled && typeof el.webkitRequestFullscreen === 'function'),
  );
}

export function isFullscreen(): boolean {
  const doc = document as WebkitDocument;
  return Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement);
}

export async function lockLandscapeOrientation(): Promise<boolean> {
  const orientation = window.screen?.orientation as LockableScreenOrientation | undefined;
  if (!orientation || typeof orientation.lock !== 'function') {
    return false;
  }
  try {
    await orientation.lock('landscape');
    return true;
  } catch {
    return false;
  }
}

export function unlockOrientation(): void {
  const orientation = window.screen?.orientation as LockableScreenOrientation | undefined;
  if (!orientation || typeof orientation.unlock !== 'function') return;
  try {
    orientation.unlock();
  } catch {
    // Ignore browsers that forbid unlocking outside fullscreen.
  }
}

export async function enterFullscreen(preferLandscape = false): Promise<boolean> {
  const el = document.documentElement as WebkitElement;
  try {
    if (!isFullscreen()) {
      if (typeof el.requestFullscreen === 'function') {
        try {
          await el.requestFullscreen({ navigationUI: 'hide' });
        } catch {
          await el.requestFullscreen();
        }
      } else if (typeof el.webkitRequestFullscreen === 'function') {
        await el.webkitRequestFullscreen();
      } else {
        return false;
      }
    }
    if (preferLandscape) {
      await lockLandscapeOrientation();
    }
    return isFullscreen();
  } catch {
    return false;
  }
}

export async function exitFullscreen(): Promise<void> {
  unlockOrientation();
  const doc = document as WebkitDocument;
  try {
    if (doc.fullscreenElement && typeof doc.exitFullscreen === 'function') {
      await doc.exitFullscreen();
    } else if (doc.webkitFullscreenElement && typeof doc.webkitExitFullscreen === 'function') {
      await doc.webkitExitFullscreen();
    }
  } catch {
    // Ignore exit errors if browser already exited fullscreen.
  }
}

export async function toggleFullscreen(preferLandscape = false): Promise<boolean> {
  if (isFullscreen()) {
    await exitFullscreen();
    return false;
  }
  return enterFullscreen(preferLandscape);
}

export function onFullscreenChange(listener: (active: boolean) => void): () => void {
  const handle = (): void => {
    listener(isFullscreen());
  };
  document.addEventListener('fullscreenchange', handle);
  document.addEventListener('webkitfullscreenchange', handle);
  return () => {
    document.removeEventListener('fullscreenchange', handle);
    document.removeEventListener('webkitfullscreenchange', handle);
  };
}
