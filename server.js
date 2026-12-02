const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const QRCode = require('qrcode');
const sqlite3 = require('sqlite3').verbose();

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const DB_FILE = path.join(__dirname, 'cafe.db');
const TABLES_JSON = path.join(__dirname, 'tables.json');
const db = new sqlite3.Database(DB_FILE);

const defaultTables = [
    { table_number: '01', qr_token: 'tbl-01-x9a8b' },
    { table_number: '02', qr_token: 'tbl-02-c7d6e' },
    { table_number: '03', qr_token: 'tbl-03-f5g4h' }
];

function runAsync(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function (err) {
            if (err) reject(err);
            else resolve(this);
        });
    });
}

function getAsync(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) reject(err);
            else resolve(row);
        });
    });
}

function allAsync(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows);
        });
    });
}

async function initDatabase() {
    await runAsync(`
        CREATE TABLE IF NOT EXISTS cafe_tables (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            table_number TEXT NOT NULL UNIQUE,
            qr_token TEXT NOT NULL UNIQUE,
            status TEXT DEFAULT 'active',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);

    await runAsync(`
        CREATE TABLE IF NOT EXISTS service_calls (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            table_id INTEGER NOT NULL,
            request_type TEXT NOT NULL,
            notes TEXT,
            status TEXT DEFAULT 'PENDING',
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            acknowledged_at DATETIME,
            resolved_at DATETIME,
            FOREIGN KEY (table_id) REFERENCES cafe_tables(id) ON DELETE CASCADE
        )
    `);

    // Pastikan kolom acknowledged_at ada jika tabel sudah dibuat sebelumnya
    const cols = await allAsync(`PRAGMA table_info(service_calls)`);
    const hasAckCol = cols.some(c => c.name === 'acknowledged_at');
    if (!hasAckCol) {
        await runAsync(`ALTER TABLE service_calls ADD COLUMN acknowledged_at DATETIME`);
    }

    const countRow = await getAsync(`SELECT COUNT(*) AS cnt FROM cafe_tables`);
    if (countRow.cnt === 0) {
        let seedData = defaultTables;
        if (fs.existsSync(TABLES_JSON)) {
            try {
                const parsed = JSON.parse(fs.readFileSync(TABLES_JSON, 'utf8'));
                if (Array.isArray(parsed) && parsed.length > 0) {
                    seedData = parsed.map(t => ({
                        table_number: String(t.table_number),
                        qr_token: String(t.qr_token)
                    }));
                }
            } catch (_) {}
        }
        for (const t of seedData) {
            await runAsync(
                `INSERT OR IGNORE INTO cafe_tables (table_number, qr_token) VALUES (?, ?)`,
                [t.table_number, t.qr_token]
            );
        }
    }
}

function getLocalIp() {
    const interfaces = os.networkInterfaces();
    for (const name of Object.keys(interfaces)) {
        for (const net of interfaces[name]) {
            if (net.family === 'IPv4' && !net.internal) {
                return net.address;
            }
        }
    }
    return 'localhost';
}

function formatTime(dateInput) {
    const d = dateInput ? new Date(dateInput) : new Date();
    return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

// --- API Manajemen Meja ---
app.get('/api/tables', async (req, res) => {
    try {
        const rows = await allAsync(`SELECT id, table_number, qr_token, status FROM cafe_tables ORDER BY id ASC`);
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/tables', async (req, res) => {
    const tableNumber = String(req.body.table_number || '').trim();
    if (!tableNumber) {
        return res.status(400).json({ error: 'Nomor meja wajib diisi.' });
    }

    try {
        const dup = await getAsync(
            `SELECT id FROM cafe_tables WHERE LOWER(table_number) = LOWER(?)`,
            [tableNumber]
        );
        if (dup) {
            return res.status(409).json({ error: `Nomor meja "${tableNumber}" sudah ada.` });
        }

        const randomSuffix = crypto.randomBytes(3).toString('hex');
        const slug = tableNumber.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        const qrToken = `tbl-${slug}-${randomSuffix}`;

        const result = await runAsync(
            `INSERT INTO cafe_tables (table_number, qr_token) VALUES (?, ?)`,
            [tableNumber, qrToken]
        );

        res.status(201).json({
            message: 'Meja berhasil ditambahkan!',
            data: { id: result.lastID, table_number: tableNumber, qr_token: qrToken }
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.delete('/api/tables/:id', async (req, res) => {
    const tableId = Number(req.params.id);
    try {
        const result = await runAsync(`DELETE FROM cafe_tables WHERE id = ?`, [tableId]);
        if (result.changes === 0) {
            return res.status(404).json({ error: 'Meja tidak ditemukan.' });
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- API QR Codes ---
app.get('/api/qr-codes', async (req, res) => {
    const ip = getLocalIp();
    const port = 3000;
    const baseUrl = req.query.baseUrl || `http://${ip}:${port}`;

    try {
        const tables = await allAsync(`SELECT table_number, qr_token FROM cafe_tables ORDER BY id ASC`);
        const results = await Promise.all(tables.map(async (t) => {
            const url = `${baseUrl}/customer.html?token=${t.qr_token}`;
            const qrDataUrl = await QRCode.toDataURL(url, { width: 240, margin: 2 });
            return {
                table_number: t.table_number,
                qr_token: t.qr_token,
                url,
                qrDataUrl
            };
        }));

        res.json({ detectedIp: ip, tables: results });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// --- API Validasi Meja & Panggilan ---
app.get('/api/table/:token', async (req, res) => {
    try {
        const table = await getAsync(
            `SELECT id, table_number, qr_token FROM cafe_tables WHERE qr_token = ? AND status = 'active'`,
            [req.params.token]
        );
        if (!table) return res.status(404).json({ error: 'QR Code meja tidak valid!' });
        res.json(table);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/call', async (req, res) => {
    const { token, request_type, notes } = req.body;
    try {
        const table = await getAsync(`SELECT id, table_number FROM cafe_tables WHERE qr_token = ?`, [token]);
        if (!table) return res.status(404).json({ error: 'Meja tidak ditemukan' });

        const cleanNotes = notes && String(notes).trim() ? String(notes).trim() : '-';
        const inserted = await runAsync(
            `INSERT INTO service_calls (table_id, request_type, notes, status) VALUES (?, ?, ?, 'PENDING')`,
            [table.id, request_type, cleanNotes]
        );

        const row = await getAsync(
            `SELECT sc.id, ct.table_number, sc.request_type, sc.notes, sc.status, sc.created_at
             FROM service_calls sc
             JOIN cafe_tables ct ON sc.table_id = ct.id
             WHERE sc.id = ?`,
            [inserted.lastID]
        );

        const newCall = {
            id: row.id,
            table_number: row.table_number,
            request_type: row.request_type,
            notes: row.notes || '-',
            status: row.status,
            created_at: formatTime(row.created_at)
        };

        io.emit('new_call', newCall);
        res.status(201).json({ message: 'Panggilan terkirim!', data: newCall });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/call/:id/status', async (req, res) => {
    try {
        const row = await getAsync(
            `SELECT sc.id, ct.table_number, sc.request_type, sc.status
             FROM service_calls sc
             JOIN cafe_tables ct ON sc.table_id = ct.id
             WHERE sc.id = ?`,
            [Number(req.params.id)]
        );
        if (!row) return res.status(404).json({ error: 'Panggilan tidak ditemukan' });
        res.json(row);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/calls', async (req, res) => {
    try {
        const rows = await allAsync(
            `SELECT sc.id, ct.table_number, sc.request_type, sc.notes, sc.status, sc.created_at
             FROM service_calls sc
             JOIN cafe_tables ct ON sc.table_id = ct.id
             WHERE sc.status != 'COMPLETED'
             ORDER BY sc.id DESC`
        );
        const formatted = rows.map(r => ({
            id: r.id,
            table_number: r.table_number,
            request_type: r.request_type,
            notes: r.notes || '-',
            status: r.status,
            created_at: formatTime(r.created_at)
        }));
        res.json(formatted);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.get('/api/calls/history', async (req, res) => {
    try {
        const rows = await allAsync(
            `SELECT sc.id, ct.table_number, sc.request_type, sc.notes, sc.status, sc.created_at, sc.acknowledged_at, sc.resolved_at
             FROM service_calls sc
             JOIN cafe_tables ct ON sc.table_id = ct.id
             ORDER BY sc.id DESC
             LIMIT 100`
        );
        res.json(rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/call/:id/ack', async (req, res) => {
    const callId = Number(req.params.id);
    try {
        const existing = await getAsync(
            `SELECT sc.id, ct.table_number, sc.status
             FROM service_calls sc
             JOIN cafe_tables ct ON sc.table_id = ct.id
             WHERE sc.id = ?`,
            [callId]
        );
        if (!existing) return res.status(404).json({ error: 'Panggilan tidak ditemukan' });

        await runAsync(
            `UPDATE service_calls
             SET status = 'ACKNOWLEDGED',
                 acknowledged_at = COALESCE(acknowledged_at, CURRENT_TIMESTAMP)
             WHERE id = ? AND status = 'PENDING'`,
            [callId]
        );

        io.emit('call_acknowledged', { id: callId, table_number: existing.table_number });
        res.json({ success: true, id: callId, status: 'ACKNOWLEDGED' });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/call/:id/complete', async (req, res) => {
    const callId = Number(req.params.id);
    try {
        const existing = await getAsync(
            `SELECT sc.id, ct.table_number
             FROM service_calls sc
             JOIN cafe_tables ct ON sc.table_id = ct.id
             WHERE sc.id = ?`,
            [callId]
        );
        await runAsync(
            `UPDATE service_calls SET status = 'COMPLETED', resolved_at = CURRENT_TIMESTAMP WHERE id = ?`,
            [callId]
        );
        io.emit('call_completed', { id: callId, table_number: existing ? existing.table_number : null });
        res.json({ success: true, id: callId });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

const PORT = 3000;
initDatabase()
    .then(() => {
        server.listen(PORT, '0.0.0.0', () => {
            const ip = getLocalIp();
            console.log(`\n=== SERVER JALAN (SQLite: cafe.db) ===`);
            console.log(`Kelola Meja (Admin): http://localhost:${PORT}/admin.html`);
            console.log(`Generator QR Meja  : http://localhost:${PORT}/qr.html`);
            console.log(`Dashboard Waitress : http://localhost:${PORT}/waitress.html`);
            console.log(`Akses dari HP (WiFi): http://${ip}:${PORT}/qr.html\n`);
        });
    })
    .catch(err => {
        console.error('Gagal inisialisasi database:', err);
        process.exit(1);
    });
