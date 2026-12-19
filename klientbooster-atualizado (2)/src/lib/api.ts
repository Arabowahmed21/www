import { auth } from './firebase';

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function isProxyRedirectError(err: unknown): boolean {
  if (err instanceof ApiError && err.code === 'PROXY_REDIRECT') return true;
  if (err instanceof TypeError && /failed to fetch|networkerror|load failed/i.test(err.message)) {
    return true;
  }
  return false;
}

async function getBearerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new ApiError(401, 'UNAUTHORIZED', 'Please sign in first.');
  return user.getIdToken();
}

async function safeFetch(input: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(input, {
      ...init,
      credentials: 'include',
      cache: 'no-store',
    });
  } catch (err) {
    if (err instanceof TypeError) {
      throw new ApiError(
        401,
        'PROXY_REDIRECT',
        'Preview proxy blocked the API request. Falling back to direct connection.'
      );
    }
    throw err;
  }
}

function looksLikeProxyHtml(res: Response, raw: string): boolean {
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('text/html')) return true;
  if (res.redirected) {
    const u = (res.url || '').toLowerCase();
    if (u.includes('__cookie_check') || u.includes('aistudio.google.com') || u.includes('applet-auth')) {
      return true;
    }
  }
  const head = raw.trimStart().slice(0, 64).toLowerCase();
  if (head.startsWith('<!doctype html') || head.startsWith('<html')) return true;
  return false;
}

async function parseJsonResponse(
  res: Response,
  fallbackCode: string,
  fallbackMessage: string
): Promise<Record<string, unknown>> {
  const raw = await res.text();
  if (looksLikeProxyHtml(res, raw)) {
    throw new ApiError(
      401,
      'PROXY_REDIRECT',
      'Preview auth proxy returned HTML instead of JSON.'
    );
  }
  let parsed: unknown = null;
  if (raw.trim().length > 0) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = null;
    }
  }
  const obj =
    parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;

  // Sem servidor próprio (ex.: Netlify), /api/* devolve 404/405/5xx sem JSON: usa a ligação directa ao Firebase.
  if (!res.ok && !obj && [404, 405, 502, 503, 504].includes(res.status)) {
    throw new ApiError(
      503,
      'PROXY_REDIRECT',
      'API server is not available here. Falling back to direct connection.'
    );
  }

  if (!res.ok) {
    const code = typeof obj?.code === 'string' && obj.code ? obj.code : fallbackCode;
    const message =
      typeof obj?.error === 'string' && obj.error
        ? obj.error
        : res.status === 413
        ? 'File is too large. Please upload an image of 5 MB or smaller.'
        : `${fallbackMessage} (HTTP ${res.status})`;
    throw new ApiError(res.status, code, message);
  }

  if (!obj) {
    const ct = res.headers.get('content-type') || 'unknown';
    throw new ApiError(
      res.status || 502,
      'INVALID_RESPONSE',
      `Unexpected server response (HTTP ${res.status}, ${ct}). Please try again.`
    );
  }
  return obj;
}

export async function apiPost<T = Record<string, unknown>>(path: string, body?: unknown): Promise<T> {
  const token = await getBearerToken();
  const res = await safeFetch(path, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body ?? {}),
  });
  return (await parseJsonResponse(res, 'API_ERROR', 'Request failed.')) as T;
}

export async function apiGet<T = Record<string, unknown>>(path: string): Promise<T> {
  const token = await getBearerToken();
  const res = await safeFetch(path, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });
  return (await parseJsonResponse(res, 'API_ERROR', 'Request failed.')) as T;
}

export interface UploadedProof {
  url: string;
  sha256: string;
  sizeBytes: number;
  ext: string;
}

async function computeSha256Hex(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function compressImageToDataUrl(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image file.'));
      el.src = objectUrl;
    });
    const maxDim = 960;
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;
    if (width > maxDim || height > maxDim) {
      const scale = maxDim / Math.max(width, height);
      width = Math.max(1, Math.round(width * scale));
      height = Math.max(1, Math.round(height * scale));
    }
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas is unavailable in this browser.');

    for (const [scale, quality] of [
      [1, 0.72],
      [1, 0.55],
      [0.8, 0.5],
      [0.65, 0.42],
      [0.5, 0.35],
    ] as const) {
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      if (dataUrl.length <= 420_000) return dataUrl;
    }
    throw new ApiError(413, 'FILE_TOO_LARGE', 'Image is too large. Please upload a smaller screenshot.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function uploadProofFile(file: File): Promise<UploadedProof> {
  const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
  const mime = (file.type || '').toLowerCase();
  const hasAllowedExt = /\.(jpe?g|png|webp)$/i.test(file.name || '');
  if (!allowed.includes(mime) && !(mime === '' && hasAllowedExt)) {
    throw new ApiError(400, 'INVALID_IMAGE', 'Only JPG, PNG, or WEBP images are allowed.');
  }
  if (file.size > 5 * 1024 * 1024) {
    throw new ApiError(400, 'FILE_TOO_LARGE', 'Image must be 5 MB or smaller.');
  }
  const token = await getBearerToken();
  const form = new FormData();
  form.append('file', file);
  try {
    const res = await safeFetch('/api/uploads/proof', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      body: form,
    });
    const data = await parseJsonResponse(res, 'UPLOAD_ERROR', 'Upload failed.');
    if (
      typeof data.url !== 'string' ||
      !data.url ||
      typeof data.sha256 !== 'string' ||
      !data.sha256
    ) {
      throw new ApiError(
        502,
        'INVALID_UPLOAD_RESPONSE',
        'Upload response was incomplete. Please try uploading the screenshot again.'
      );
    }
    return {
      url: data.url,
      sha256: data.sha256,
      sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : file.size,
      ext: typeof data.ext === 'string' ? data.ext : '',
    };
  } catch (err) {
    // Se o servidor não conseguir guardar a imagem (erro 5xx, proxy ou rede), usa a imagem comprimida em vez de bloquear o utilizador.
    const serverFailed = err instanceof ApiError && err.status >= 500;
    if (!isProxyRedirectError(err) && !serverFailed) throw err;
    const [sha256, dataUrl] = await Promise.all([
      computeSha256Hex(file),
      compressImageToDataUrl(file),
    ]);
    return {
      url: dataUrl,
      sha256,
      sizeBytes: file.size,
      ext: 'jpg',
    };
  }
}
