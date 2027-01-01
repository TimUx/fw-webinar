/** Progress on this device. Names and answers are not stored, because devices are often shared. */
export interface Progress { slideId: string; visited: string[] }

const key = (webinarId: string) => `webinar-progress-${webinarId}`;

export function loadProgress(webinarId: string): Progress | null {
  try {
    const progress = JSON.parse(localStorage.getItem(key(webinarId)) ?? 'null');
    return progress && Array.isArray(progress.visited) ? progress : null;
  } catch {
    return null;
  }
}

export function saveProgress(webinarId: string, progress: Progress | null): void {
  try {
    if (progress) localStorage.setItem(key(webinarId), JSON.stringify(progress));
    else localStorage.removeItem(key(webinarId));
  } catch {
    // Private mode without storage: the webinar works, but cannot be continued later
  }
}
