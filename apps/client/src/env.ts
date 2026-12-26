declare const __PAWBRAWL_API_URL__: string;
declare const __PAWBRAWL_WS_URL__: string;

export interface ClientEndpoints {
  readonly apiUrl: string;
  readonly wsUrl: string;
}

export function getClientEndpoints(): ClientEndpoints {
  const apiUrl = (typeof __PAWBRAWL_API_URL__ === 'string' ? __PAWBRAWL_API_URL__ : '').replace(
    /\/+$/,
    '',
  );
  const wsUrl = (typeof __PAWBRAWL_WS_URL__ === 'string' ? __PAWBRAWL_WS_URL__ : '').replace(
    /\/+$/,
    '',
  );

  if (apiUrl && wsUrl) {
    return { apiUrl, wsUrl };
  }

  // Fallback for same-origin reverse proxy or local dev preview.
  const isHttps = window.location.protocol === 'https:';
  const defaultApi = apiUrl || `${window.location.protocol}//${window.location.hostname}:3001`;
  const defaultWs = wsUrl || `${isHttps ? 'wss' : 'ws'}://${window.location.hostname}:3001/ws`;
  return { apiUrl: defaultApi, wsUrl: defaultWs };
}
