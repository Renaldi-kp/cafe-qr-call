(function () {
  const STORAGE_TABLES = 'cafe_qr_demo_tables_v2';
  const STORAGE_CALLS = 'cafe_qr_demo_calls_v2';
  const CHANNEL_NAME = 'cafe_qr_demo_channel_v2';

  function makeToken(tableNumber) {
    const rand = Math.random().toString(36).substring(2, 7);
    return `tbl-${String(tableNumber).trim().toLowerCase().replace(/\s+/g, '-')}-${rand}`;
  }

  function makeQrDataUrl(text) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="180" height="180" viewBox="0 0 180 180">
      <rect width="180" height="180" fill="#ffffff"/>
      <rect x="12" y="12" width="44" height="44" fill="none" stroke="#111827" stroke-width="6"/>
      <rect x="24" y="24" width="20" height="20" fill="#111827"/>
      <rect x="124" y="12" width="44" height="44" fill="none" stroke="#111827" stroke-width="6"/>
      <rect x="136" y="24" width="20" height="20" fill="#111827"/>
      <rect x="12" y="124" width="44" height="44" fill="none" stroke="#111827" stroke-width="6"/>
      <rect x="24" y="136" width="20" height="20" fill="#111827"/>
      <rect x="72" y="20" width="12" height="12" fill="#111827"/>
      <rect x="92" y="32" width="12" height="12" fill="#111827"/>
      <rect x="72" y="52" width="12" height="12" fill="#111827"/>
      <rect x="24" y="74" width="14" height="12" fill="#111827"/>
      <rect x="52" y="88" width="14" height="12" fill="#111827"/>
      <rect x="76" y="76" width="28" height="28" fill="none" stroke="#111827" stroke-width="5"/>
      <rect x="85" y="85" width="10" height="10" fill="#111827"/>
      <rect x="120" y="76" width="14" height="12" fill="#111827"/>
      <rect x="144" y="92" width="16" height="12" fill="#111827"/>
      <rect x="76" y="120" width="12" height="16" fill="#111827"/>
      <rect x="98" y="132" width="16" height="12" fill="#111827"/>
      <rect x="124" y="122" width="14" height="14" fill="#111827"/>
      <rect x="146" y="142" width="16" height="16" fill="#111827"/>
      <text x="90" y="173" text-anchor="middle" font-family="monospace" font-size="9" fill="#374151">${String(text).slice(0, 22)}</text>
    </svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  function enrichTable(t) {
    const num = String(t.table_number ?? t.number ?? '').trim();
    const token = t.qr_token || t.token || makeToken(num || 'table');
    const url = `${window.location.origin}/customer.html?token=${encodeURIComponent(token)}`;
    return {
      ...t,
      id: t.id ?? Date.now(),
      table_number: num,
      qr_token: token,
      token,
      url,
      qrDataUrl: t.qrDataUrl || makeQrDataUrl(url)
    };
  }

  const defaultTables = [
    enrichTable({ id: 1, table_number: '01', qr_token: 'tbl-01-demo1' }),
    enrichTable({ id: 2, table_number: '02', qr_token: 'tbl-02-demo2' }),
    enrichTable({ id: 3, table_number: '03', qr_token: 'tbl-03-demo3' })
  ];

  const channel = typeof BroadcastChannel !== 'undefined'
    ? new BroadcastChannel(CHANNEL_NAME)
    : null;

  const listeners = {
    new_call: [],
    call_completed: [],
    tables_updated: []
  };

  function emitLocal(eventName, payload) {
    (listeners[eventName] || []).forEach((fn) => {
      try { fn(payload); } catch (_) {}
    });
    if (channel) {
      channel.postMessage({ type: eventName, payload });
    }
  }

  if (channel) {
    channel.onmessage = (event) => {
      const msg = event.data;
      if (!msg || !msg.type) return;
      (listeners[msg.type] || []).forEach((fn) => {
        try { fn(msg.payload); } catch (_) {}
      });
    };
  }

  function getTables() {
    const raw = localStorage.getItem(STORAGE_TABLES);
    if (!raw) {
      localStorage.setItem(STORAGE_TABLES, JSON.stringify(defaultTables));
      return defaultTables.map(enrichTable);
    }
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(enrichTable) : defaultTables.map(enrichTable);
    } catch (_) {
      return defaultTables.map(enrichTable);
    }
  }

  function saveTables(tables) {
    const normalized = tables.map(enrichTable);
    localStorage.setItem(STORAGE_TABLES, JSON.stringify(normalized));
    emitLocal('tables_updated', normalized);
    return normalized;
  }

  function normalizeRequestType(body) {
    const raw = body.request_type ?? body.type ?? body.need ?? body.reason ?? 'CALL_WAITRESS';
    const str = String(raw).trim();
    if (!str) return 'CALL_WAITRESS';
    if (str === 'CALL_WAITRESS' || str === 'REQUEST_BILL' || str === 'REQUEST_CUTLERY') {
      return str;
    }
    const lower = str.toLowerCase();
    if (lower.includes('bill') || lower.includes('bayar')) return 'REQUEST_BILL';
    if (lower.includes('alat') || lower.includes('sendok') || lower.includes('tambahan')) return 'REQUEST_CUTLERY';
    return str;
  }

  function getCalls() {
    const raw = localStorage.getItem(STORAGE_CALLS);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function saveCalls(calls) {
    localStorage.setItem(STORAGE_CALLS, JSON.stringify(calls));
  }

  function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  async function handleDemoApi(urlStr, options = {}) {
    const url = new URL(urlStr, window.location.origin);
    const path = url.pathname;
    const method = (options.method || 'GET').toUpperCase();
    const body = options.body ? JSON.parse(options.body) : {};

    if (path === '/api/tables' && method === 'GET') {
      return jsonResponse(getTables());
    }

    if (path === '/api/tables' && method === 'POST') {
      const tableNumber = String(body.table_number ?? body.number ?? body.tableNumber ?? '').trim();
      if (!tableNumber) {
        return jsonResponse({ error: 'Nomor meja wajib diisi' }, 400);
      }
      const created = enrichTable({
        id: Date.now(),
        table_number: tableNumber,
        qr_token: body.qr_token || body.token || makeToken(tableNumber)
      });
      const updated = saveTables([...getTables(), created]);
      return jsonResponse(updated.find((t) => t.id === created.id) || created, 201);
    }

    const delMatch = path.match(/^\/api\/tables\/([^/]+)$/);
    if (delMatch && method === 'DELETE') {
      const target = decodeURIComponent(delMatch[1]);
      const filtered = getTables().filter(
        (t) => String(t.id) !== target && String(t.qr_token) !== target && String(t.table_number) !== target
      );
      saveTables(filtered);
      return jsonResponse({ success: true });
    }

    const tblTokenMatch = path.match(/^\/api\/table\/([^/]+)$/);
    if (tblTokenMatch && method === 'GET') {
      const token = decodeURIComponent(tblTokenMatch[1]);
      const found = getTables().find(
        (t) => t.qr_token === token || t.token === token || String(t.table_number) === token
      );
      if (!found) {
        return jsonResponse({ error: 'Meja tidak ditemukan' }, 404);
      }
      return jsonResponse(found);
    }

    if (path === '/api/qr-codes' && method === 'GET') {
      const tables = getTables();
      return jsonResponse({
        baseUrl: window.location.origin,
        ip: window.location.hostname,
        detectedIp: window.location.hostname,
        tables
      });
    }

    if (path === '/api/calls' && method === 'GET') {
      return jsonResponse(getCalls().filter((c) => c.status !== 'COMPLETED'));
    }

    if (path === '/api/calls/history' && method === 'GET') {
      return jsonResponse(getCalls());
    }

    if (path === '/api/call' && method === 'POST') {
      const tables = getTables();
      const table = tables.find(
        (t) => t.qr_token === body.token || t.token === body.token || String(t.table_number) === String(body.table_number)
      );
      const now = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
      const reqType = normalizeRequestType(body);
      const noteText = body.notes ?? body.note ?? '';
      const newCall = {
        id: Date.now(),
        table_number: body.table_number || (table ? table.table_number : '?'),
        qr_token: body.token || (table ? table.qr_token : ''),
        request_type: reqType,
        need: reqType,
        notes: noteText,
        note: noteText,
        status: 'ACTIVE',
        created_at: now,
        completed_at: null
      };
      const calls = getCalls();
      calls.unshift(newCall);
      saveCalls(calls);
      emitLocal('new_call', newCall);
      return jsonResponse(newCall, 201);
    }

    const completeMatch = path.match(/^\/api\/call\/([^/]+)\/complete$/);
    if (completeMatch && method === 'POST') {
      const id = decodeURIComponent(completeMatch[1]);
      const now = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
      const calls = getCalls().map((c) =>
        String(c.id) === id ? { ...c, status: 'COMPLETED', completed_at: now } : c
      );
      saveCalls(calls);
      emitLocal('call_completed', id);
      return jsonResponse({ success: true, id });
    }

    return null;
  }

  const origFetch = window.fetch.bind(window);
  const isVercelDemo = window.location.hostname.endsWith('.vercel.app');
  let backendAvailable = isVercelDemo ? false : null;

  window.fetch = async function (input, init) {
    const urlStr = typeof input === 'string' ? input : (input && input.url) || '';
    const isApi = urlStr.startsWith('/api/');

    if (!isApi) {
      return origFetch(input, init);
    }

    if (backendAvailable === false) {
      const demoRes = await handleDemoApi(urlStr, init);
      if (demoRes) return demoRes;
    }

    try {
      const res = await origFetch(input, init);
      const contentType = res.headers.get('content-type') || '';
      if (res.status >= 500 || (res.status === 404 && !contentType.includes('application/json'))) {
        backendAvailable = false;
        const demoRes = await handleDemoApi(urlStr, init);
        if (demoRes) return demoRes;
      } else {
        backendAvailable = true;
      }
      return res;
    } catch (_) {
      backendAvailable = false;
      const demoRes = await handleDemoApi(urlStr, init);
      if (demoRes) return demoRes;
      throw _;
    }
  };

  window.io = function () {
    const useDemoSocket = isVercelDemo || backendAvailable === false;
    if (!useDemoSocket && typeof window.__realIo === 'function') {
      return window.__realIo();
    }
    return {
      on(event, cb) {
        if (!listeners[event]) listeners[event] = [];
        listeners[event].push(cb);
      },
      emit(event, data) {
        emitLocal(event, data);
      },
      off() {},
      disconnect() {}
    };
  };
})();
