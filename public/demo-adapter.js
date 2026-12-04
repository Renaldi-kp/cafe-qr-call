(function () {
  const SUPABASE_URL = "https://fxpcopoiqiowbsfchaap.supabase.co".replace(/\/+$/, '');
  const SUPABASE_KEY = "sb_publishable_qQiSUuMBC9x1FpDiNx_BLw_B51_YzWY";
  const HAS_SUPABASE =
    SUPABASE_URL.startsWith('https://') &&
    SUPABASE_KEY.length > 15 &&
    !SUPABASE_KEY.includes('sb_publishable_qQiSUuMBC9x1FpDiNx_BLw_B51_YzWY');

  const STORAGE_TABLES = 'cafe_qr_demo_tables_v2';
  const STORAGE_CALLS = 'cafe_qr_demo_calls_v2';
  const CHANNEL_NAME = 'cafe_qr_demo_channel_v2';

  function makeToken(tableNumber) {
    const rand = Math.random().toString(36).substring(2, 7);
    return `tbl-${String(tableNumber).trim().toLowerCase().replace(/\s+/g, '-')}-${rand}`;
  }

  function makeRealQrUrl(text) {
    return `https://api.qrserver.com/v1/create-qr-code/?size=220x220&margin=8&data=${encodeURIComponent(String(text))}`;
  }

  function inferTableNumberFromToken(token) {
    const match = String(token || '').match(/^tbl-([a-z0-9-]+?)-[a-z0-9]{4,7}$/i);
    if (!match) return null;
    return match[1].replace(/-/g, ' ').toUpperCase();
  }

  function enrichTable(t) {
    const num = String(t.table_number ?? t.number ?? '').trim();
    const token = t.qr_token || t.token || makeToken(num || 'table');
    const url = `${window.location.origin}/customer.html?token=${encodeURIComponent(token)}`;
    return {
      ...t,
      id: t.id ?? Date.now(),
      table_number: num || inferTableNumberFromToken(token) || '01',
      qr_token: token,
      token,
      url,
      qrDataUrl: makeRealQrUrl(url)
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

  const origFetch = window.fetch.bind(window);

  async function sbRequest(endpoint, options = {}) {
    const res = await origFetch(`${SUPABASE_URL}/rest/v1/${endpoint}`, {
      ...options,
      headers: {
        apikey: SUPABASE_KEY,
        Authorization: `Bearer ${SUPABASE_KEY}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
        ...(options.headers || {})
      }
    });
    if (!res.ok) {
      const errText = await res.text();
      throw new Error(errText || `Supabase error ${res.status}`);
    }
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  function normalizeCallRow(row) {
    const reqType = row.request_type || 'CALL_WAITRESS';
    const noteText = row.notes || '';
    return {
      ...row,
      need: reqType,
      note: noteText
    };
  }

  function getLocalTables() {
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

  function saveLocalTables(tables) {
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

  function getLocalCalls() {
    const raw = localStorage.getItem(STORAGE_CALLS);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function saveLocalCalls(calls) {
    localStorage.setItem(STORAGE_CALLS, JSON.stringify(calls));
  }

  function jsonResponse(data, status = 200) {
    return new Response(JSON.stringify(data), {
      status,
      headers: { 'Content-Type': 'application/json' }
    });
  }

  async function fetchTablesFromStore() {
    if (!HAS_SUPABASE) return getLocalTables();
    const rows = await sbRequest('cafe_tables?select=*&order=id.asc');
    return (Array.isArray(rows) ? rows : []).map(enrichTable);
  }

  async function fetchCallsFromStore() {
    if (!HAS_SUPABASE) return getLocalCalls().map(normalizeCallRow);
    const rows = await sbRequest('cafe_calls?select=*&order=id.desc');
    return (Array.isArray(rows) ? rows : []).map(normalizeCallRow);
  }

  async function handleDemoApi(urlStr, options = {}) {
    const url = new URL(urlStr, window.location.origin);
    const path = url.pathname;
    const method = (options.method || 'GET').toUpperCase();
    const body = options.body ? JSON.parse(options.body) : {};

    if (path === '/api/tables' && method === 'GET') {
      return jsonResponse(await fetchTablesFromStore());
    }

    if (path === '/api/tables' && method === 'POST') {
      const tableNumber = String(body.table_number ?? body.number ?? body.tableNumber ?? '').trim();
      if (!tableNumber) {
        return jsonResponse({ error: 'Nomor meja wajib diisi' }, 400);
      }
      const token = body.qr_token || body.token || makeToken(tableNumber);
      if (HAS_SUPABASE) {
        const inserted = await sbRequest('cafe_tables', {
          method: 'POST',
          body: JSON.stringify([{ table_number: tableNumber, qr_token: token }])
        });
        const created = enrichTable((inserted && inserted[0]) || { table_number: tableNumber, qr_token: token });
        emitLocal('tables_updated', await fetchTablesFromStore());
        return jsonResponse(created, 201);
      }
      const created = enrichTable({ id: Date.now(), table_number: tableNumber, qr_token: token });
      const updated = saveLocalTables([...getLocalTables(), created]);
      return jsonResponse(updated.find((t) => t.id === created.id) || created, 201);
    }

    const delMatch = path.match(/^\/api\/tables\/([^/]+)$/);
    if (delMatch && method === 'DELETE') {
      const target = decodeURIComponent(delMatch[1]);
      if (HAS_SUPABASE) {
        const enc = encodeURIComponent(target);
        await sbRequest(`cafe_tables?or=(id.eq.${enc},qr_token.eq.${enc},table_number.eq.${enc})`, {
          method: 'DELETE'
        });
        emitLocal('tables_updated', await fetchTablesFromStore());
        return jsonResponse({ success: true });
      }
      const filtered = getLocalTables().filter(
        (t) => String(t.id) !== target && String(t.qr_token) !== target && String(t.table_number) !== target
      );
      saveLocalTables(filtered);
      return jsonResponse({ success: true });
    }

    const tblTokenMatch = path.match(/^\/api\/table\/([^/]+)$/);
    if (tblTokenMatch && method === 'GET') {
      const token = decodeURIComponent(tblTokenMatch[1]);
      const tables = await fetchTablesFromStore();
      let found = tables.find(
        (t) => t.qr_token === token || t.token === token || String(t.table_number) === token
      );
      if (!found) {
        const inferredNum = inferTableNumberFromToken(token);
        if (inferredNum || token.startsWith('tbl-')) {
          found = enrichTable({
            id: Date.now(),
            table_number: inferredNum || token,
            qr_token: token
          });
        }
      }
      if (!found) {
        return jsonResponse({ error: 'Meja tidak ditemukan' }, 404);
      }
      return jsonResponse(found);
    }

    if (path === '/api/qr-codes' && method === 'GET') {
      const tables = await fetchTablesFromStore();
      return jsonResponse({
        baseUrl: window.location.origin,
        ip: window.location.hostname,
        detectedIp: window.location.hostname,
        tables
      });
    }

    if (path === '/api/calls' && method === 'GET') {
      const calls = await fetchCallsFromStore();
      return jsonResponse(calls.filter((c) => c.status !== 'COMPLETED'));
    }

    if (path === '/api/calls/history' && method === 'GET') {
      return jsonResponse(await fetchCallsFromStore());
    }

    if (path === '/api/call' && method === 'POST') {
      const tables = await fetchTablesFromStore();
      const table = tables.find(
        (t) => t.qr_token === body.token || t.token === body.token || String(t.table_number) === String(body.table_number)
      );
      const inferredNum = body.table_number || (table ? table.table_number : inferTableNumberFromToken(body.token)) || '?';
      const now = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
      const reqType = normalizeRequestType(body);
      const noteText = body.notes ?? body.note ?? '';
      const payload = {
        table_number: String(inferredNum),
        qr_token: body.token || (table ? table.qr_token : ''),
        request_type: reqType,
        notes: noteText,
        status: 'ACTIVE',
        created_at: now,
        completed_at: null
      };

      if (HAS_SUPABASE) {
        try {
          const inserted = await sbRequest('cafe_calls', {
            method: 'POST',
            body: JSON.stringify([payload])
          });
          const newCall = normalizeCallRow((inserted && inserted[0]) || { ...payload, id: Date.now() });
          emitLocal('new_call', newCall);
          return jsonResponse(newCall, 201);
        } catch (err) {
          return jsonResponse({ error: 'Gagal kirim ke Supabase: ' + (err.message || err) }, 500);
        }
      }

      const newCall = normalizeCallRow({ ...payload, id: Date.now() });
      const calls = getLocalCalls();
      calls.unshift(newCall);
      saveLocalCalls(calls);
      emitLocal('new_call', newCall);
      return jsonResponse(newCall, 201);
    }

    const completeMatch = path.match(/^\/api\/call\/([^/]+)\/complete$/);
    if (completeMatch && method === 'POST') {
      const id = decodeURIComponent(completeMatch[1]);
      const now = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
      if (HAS_SUPABASE) {
        await sbRequest(`cafe_calls?id=eq.${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'COMPLETED', completed_at: now })
        });
        emitLocal('call_completed', id);
        return jsonResponse({ success: true, id });
      }
      const calls = getLocalCalls().map((c) =>
        String(c.id) === id ? { ...c, status: 'COMPLETED', completed_at: now } : c
      );
      saveLocalCalls(calls);
      emitLocal('call_completed', id);
      return jsonResponse({ success: true, id });
    }

    return null;
  }

  const isVercelDemo = window.location.hostname.endsWith('.vercel.app');
  let backendAvailable = (isVercelDemo || HAS_SUPABASE) ? false : null;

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
    const useDemoSocket = isVercelDemo || HAS_SUPABASE || backendAvailable === false;
    if (!useDemoSocket && typeof window.__realIo === 'function') {
      return window.__realIo();
    }

    let lastSignature = '';
    if (HAS_SUPABASE) {
      setInterval(async () => {
        try {
          const calls = await fetchCallsFromStore();
          const sig = JSON.stringify(calls.map((c) => [c.id, c.status, c.completed_at]));
          if (lastSignature && sig !== lastSignature) {
            const activeCalls = calls.filter((c) => c.status !== 'COMPLETED');
            if (activeCalls.length > 0) {
              emitLocal('new_call', activeCalls[0]);
            } else {
              emitLocal('call_completed', 'sync');
            }
          }
          lastSignature = sig;
        } catch (_) {}
      }, 1500);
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