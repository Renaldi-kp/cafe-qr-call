(function () {
  const STORAGE_TABLES = 'cafe_qr_demo_tables_v1';
  const STORAGE_CALLS = 'cafe_qr_demo_calls_v1';
  const CHANNEL_NAME = 'cafe_qr_demo_channel_v1';

  const defaultTables = [
    { id: 'tbl-01', table_number: '1', token: 'tbl-01-x9a8b' },
    { id: 'tbl-02', table_number: '2', token: 'tbl-02-k4m2p' },
    { id: 'tbl-03', table_number: '3', token: 'tbl-03-z7q1w' }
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
      return [...defaultTables];
    }
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [...defaultTables];
    } catch (_) {
      return [...defaultTables];
    }
  }

  function saveTables(tables) {
    localStorage.setItem(STORAGE_TABLES, JSON.stringify(tables));
    emitLocal('tables_updated', tables);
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

  function makeToken(tableNumber) {
    const rand = Math.random().toString(36).substring(2, 7);
    return `tbl-${String(tableNumber).trim().toLowerCase().replace(/\s+/g, '-')}-${rand}`;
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
      const tables = getTables();
      const tableNumber = String(body.table_number ?? body.number ?? body.tableNumber ?? '').trim();
      if (!tableNumber) {
        return jsonResponse({ error: 'Nomor meja wajib diisi' }, 400);
      }
      const newTable = {
        id: `tbl-${Date.now()}`,
        table_number: tableNumber,
        token: body.token || makeToken(tableNumber)
      };
      tables.push(newTable);
      saveTables(tables);
      return jsonResponse(newTable, 201);
    }

    const delMatch = path.match(/^\/api\/tables\/([^/]+)$/);
    if (delMatch && method === 'DELETE') {
      const target = decodeURIComponent(delMatch[1]);
      const filtered = getTables().filter(
        (t) => String(t.id) !== target && String(t.token) !== target && String(t.table_number) !== target
      );
      saveTables(filtered);
      return jsonResponse({ success: true });
    }

    const tblTokenMatch = path.match(/^\/api\/table\/([^/]+)$/);
    if (tblTokenMatch && method === 'GET') {
      const token = decodeURIComponent(tblTokenMatch[1]);
      const found = getTables().find((t) => t.token === token || t.table_number === token);
      if (!found) {
        return jsonResponse({ error: 'Meja tidak ditemukan' }, 404);
      }
      return jsonResponse(found);
    }

    if (path === '/api/qr-codes' && method === 'GET') {
      const tables = getTables();
      const origin = window.location.origin;
      return jsonResponse({
        baseUrl: origin,
        ip: window.location.hostname,
        tables: tables.map((t) => ({
          ...t,
          url: `${origin}/customer.html?token=${encodeURIComponent(t.token)}`
        }))
      });
    }

    if (path === '/api/calls' && method === 'GET') {
      const active = getCalls().filter((c) => c.status !== 'completed');
      return jsonResponse(active);
    }

    if (path === '/api/calls/history' && method === 'GET') {
      return jsonResponse(getCalls());
    }

    if (path === '/api/call' && method === 'POST') {
      const tables = getTables();
      const table = tables.find(
        (t) => t.token === body.token || String(t.table_number) === String(body.table_number)
      );
      const now = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
      const newCall = {
        id: `call-${Date.now()}`,
        table_number: body.table_number || (table ? table.table_number : '?'),
        token: body.token || (table ? table.token : ''),
        need: body.need || body.reason || body.type || 'Panggil Waitress',
        note: body.note || '',
        status: 'active',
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
        String(c.id) === id ? { ...c, status: 'completed', completed_at: now } : c
      );
      saveCalls(calls);
      emitLocal('call_completed', id);
      return jsonResponse({ success: true, id });
    }

    return null;
  }

  const origFetch = window.fetch.bind(window);
  let backendAvailable = null;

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
    const useDemoSocket = window.location.hostname.endsWith('.vercel.app') || backendAvailable === false;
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