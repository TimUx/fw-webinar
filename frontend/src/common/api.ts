export class ApiError extends Error {
  status: number;
  details: Record<string, unknown>;

  constructor(status: number, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

const TOKEN_KEY = 'webinar-admin-token';
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export function setToken(token: string | null): void {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
  window.dispatchEvent(new Event('session'));
}

export interface RequestOptions { method?: string; body?: unknown; signal?: AbortSignal }

/** Send a request. Errors contain a message that can be shown to the user. */
export async function request(path: string, { method, body, signal }: RequestOptions = {}): Promise<Response> {
  const isAdmin = path.startsWith('/admin/');
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      signal,
      headers: {
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
        ...(isAdmin && { Authorization: `Bearer ${getToken()}` })
      },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(0, 'Keine Verbindung zum Server. Bitte prüfe deine Internetverbindung.');
  }
  if (response.ok) return response;
  if (response.status === 401 && isAdmin) setToken(null);
  const details = await response.json().catch(() => ({}));
  throw new ApiError(response.status, details.error || `Fehler ${response.status}`, details);
}

export async function api<T>(path: string, options?: RequestOptions): Promise<T> {
  const response = await request(path, options);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

/** Upload a file as administrator. Only XMLHttpRequest reports the progress. */
export function uploadFile<T>(
  path: string, file: Blob, { name = (file as File).name, fields = {}, onProgress }: {
    name?: string; fields?: Record<string, string>; onProgress?: (percent: number) => void;
  } = {}
): Promise<T> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) form.append(key, value);
    form.append('file', file, name);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api${path}`);
    xhr.setRequestHeader('Authorization', `Bearer ${getToken()}`);
    xhr.upload.onprogress = event => onProgress?.(Math.round((event.loaded / event.total) * 100));
    xhr.onerror = () => reject(new ApiError(0, 'Die Datei konnte nicht hochgeladen werden.'));
    xhr.onload = () => {
      let body: Record<string, unknown> = {};
      try { body = JSON.parse(xhr.responseText); } catch { /* answer of a proxy */ }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(body as T);
      if (xhr.status === 401) setToken(null);
      const fallback = xhr.status === 413 ? 'Die Datei ist zu groß.' : `Fehler ${xhr.status}`;
      reject(new ApiError(xhr.status, String(body.error || fallback), body));
    };
    xhr.send(form);
  });
}

export const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));
