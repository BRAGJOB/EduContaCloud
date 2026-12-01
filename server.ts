import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import express from 'express';

const IS_PROD = process.env.NODE_ENV === 'production';
const PORT = IS_PROD ? Number(process.env.PORT) || 3000 : 3000;

const ADMIN_GOOGLE_EMAIL = (
  process.env.ADMIN_GOOGLE_EMAIL ||
  process.env.VITE_ADMIN_GOOGLE_EMAIL ||
  'bjshupingahua@unsm.edu.pe'
).trim();

const GOOGLE_CLIENT_EMAIL = (process.env.GOOGLE_CLIENT_EMAIL || '').trim();
const GOOGLE_PRIVATE_KEY = (process.env.GOOGLE_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
const ENV_SPREADSHEET_ID = (process.env.GOOGLE_SPREADSHEET_ID || '').trim();
const ENV_DRIVE_FOLDER_ID = (process.env.GOOGLE_DRIVE_FOLDER_ID || '').trim();

const DB_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DB_DIR, 'educonta-db.json');

interface ServerDatabase {
  institutions?: any[];
  families: any[];
  quotas: any[];
  gradeSections: any[];
  payments: any[];
  expenses: any[];
  auditLogs: any[];
  notifications: any[];
  announcements: any[];
  googleMeta?: {
    spreadsheetId: string | null;
    spreadsheetUrl: string | null;
    driveFolderId: string | null;
    driveFolderUrl: string | null;
    lastSyncedAt: string | null;
  };
  updatedAt: string;
}

const HEADERS = {
  FAMILIAS: [
    'ID_FAMILIA',
    'CODIGO_FAMILIA',
    'ESTUDIANTE',
    'DNI_ESTUDIANTE',
    'GRADO_SECCION',
    'NOMBRE_PAPA',
    'DNI_PAPA',
    'TELEFONO_PAPA',
    'NOMBRE_MAMA',
    'DNI_MAMA',
    'TELEFONO_MAMA',
    'TALLA_POLO_ESTUDIANTE',
    'TALLA_SHORT_ESTUDIANTE',
    'TALLA_ESTATURA_CM',
    'PESO_KG',
    'TALLA_POLO_PAPA',
    'TALLA_SHORT_PAPA',
    'TALLA_POLO_MAMA',
    'TALLA_SHORT_MAMA',
    'USUARIO_ACCESO',
    'PASSWORD_ACCESO',
    'EMAIL',
    'DIRECCION',
    'ESTADO',
    'FECHA_REGISTRO',
  ],
  PAGOS: [
    'ID_PAGO',
    'NRO_RECIBO',
    'FECHA_HORA',
    'ID_FAMILIA',
    'FAMILIA',
    'ESTUDIANTE',
    'GRADO_SECCION',
    'CONCEPTO',
    'MONTO_SOLES',
    'METODO_PAGO',
    'NRO_OPERACION',
    'LINK_DRIVE_VOUCHER',
    'REGISTRADO_POR',
    'ESTADO',
    'NOTAS',
  ],
  GASTOS: [
    'ID_GASTO',
    'FECHA',
    'CATEGORIA',
    'DESCRIPCION',
    'PROVEEDOR',
    'RUC_DNI',
    'TIPO_COMPROBANTE',
    'NRO_DOCUMENTO',
    'SUBTOTAL',
    'IGV_18',
    'TOTAL_SOLES',
    'LINK_DRIVE_FACTURA',
    'REGISTRADO_POR',
    'CONCILIADO',
    'NOTAS',
  ],
  CUOTAS: [
    'ID_CONCEPTO',
    'NOMBRE_CUOTA',
    'CATEGORIA',
    'MONTO_SOLES',
    'FECHA_INICIO',
    'FECHA_VENCIMIENTO',
    'PERIODO',
    'GRADO_OBJETIVO',
    'OBLIGATORIA',
    'ESTADO',
    'DESCRIPCION',
  ],
  AUDITORIA: [
    'ID_AUDITORIA',
    'FECHA_HORA',
    'USUARIO',
    'ROL',
    'ACCION',
    'ENTIDAD_AFECTADA',
    'DETALLES',
    'VALOR_ANTERIOR',
    'VALOR_NUEVO',
  ],
  INSTITUCIONES: [
    'ID_INSTITUCION',
    'CODIGO_MODULAR',
    'NOMBRE_INSTITUCION',
    'TIPO',
    'UGEL',
    'DIRECTOR',
    'TELEFONO',
    'EMAIL',
    'DIRECCION',
    'NIVELES',
    'ANIO_LECTIVO',
    'ESTADO',
    'FECHA_REGISTRO',
  ],
};

// In-memory Service Account token cache
let cachedServiceToken: { token: string; expiresAt: number } | null = null;
let cachedWorkspaceIds: {
  spreadsheetId: string | null;
  spreadsheetUrl: string | null;
  driveFolderId: string | null;
  driveFolderUrl: string | null;
} = {
  spreadsheetId: ENV_SPREADSHEET_ID || null,
  spreadsheetUrl: ENV_SPREADSHEET_ID
    ? `https://docs.google.com/spreadsheets/d/${ENV_SPREADSHEET_ID}/edit`
    : null,
  driveFolderId: ENV_DRIVE_FOLDER_ID || null,
  driveFolderUrl: ENV_DRIVE_FOLDER_ID
    ? `https://drive.google.com/drive/folders/${ENV_DRIVE_FOLDER_ID}`
    : null,
};

function hasServiceAccountConfigured(): boolean {
  return Boolean(GOOGLE_CLIENT_EMAIL && GOOGLE_PRIVATE_KEY);
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getServiceAccountToken(): Promise<string | null> {
  if (!hasServiceAccountConfigured()) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (cachedServiceToken && cachedServiceToken.expiresAt > nowSec + 120) {
    return cachedServiceToken.token;
  }

  const header = { alg: 'RS256', typ: 'JWT' };
  const payload = {
    iss: GOOGLE_CLIENT_EMAIL,
    scope: 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive',
    aud: 'https://oauth2.googleapis.com/token',
    exp: nowSec + 3600,
    iat: nowSec,
  };

  const unsignedJwt = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(
    JSON.stringify(payload)
  )}`;

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsignedJwt);
  signer.end();
  const signature = signer.sign(GOOGLE_PRIVATE_KEY);
  const assertion = `${unsignedJwt}.${base64UrlEncode(signature)}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  if (!tokenRes.ok) {
    const errText = await tokenRes.text();
    throw new Error(`Error autenticando Service Account de Google: ${errText}`);
  }

  const tokenData = (await tokenRes.json()) as { access_token: string; expires_in?: number };
  cachedServiceToken = {
    token: tokenData.access_token,
    expiresAt: nowSec + (tokenData.expires_in || 3600),
  };

  return cachedServiceToken.token;
}

async function shareFileWithAdminEmail(accessToken: string, fileId: string) {
  if (!ADMIN_GOOGLE_EMAIL) return;
  try {
    await fetch(
      `https://www.googleapis.com/drive/v3/files/${fileId}/permissions?sendNotificationEmail=false`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          role: 'writer',
          type: 'user',
          emailAddress: ADMIN_GOOGLE_EMAIL,
        }),
      }
    );
  } catch (err) {
    console.warn('No se pudo compartir automáticamente con el correo del admin:', err);
  }
}

async function ensureServiceWorkspaceResources(accessToken: string) {
  // 1. Drive Folder
  if (!cachedWorkspaceIds.driveFolderId) {
    const folderName = 'EduConta_Archivos_Escolares_2026';
    const q = encodeURIComponent(
      `mimeType = 'application/vnd.google-apps.folder' and name = '${folderName}' and trashed = false`
    );
    const searchRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,webViewLink)`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const searchData = searchRes.ok ? ((await searchRes.json()) as any) : { files: [] };

    if (searchData.files && searchData.files.length > 0) {
      cachedWorkspaceIds.driveFolderId = searchData.files[0].id;
      cachedWorkspaceIds.driveFolderUrl =
        searchData.files[0].webViewLink ||
        `https://drive.google.com/drive/folders/${searchData.files[0].id}`;
    } else {
      const createRes = await fetch(
        'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            name: folderName,
            mimeType: 'application/vnd.google-apps.folder',
          }),
        }
      );
      if (createRes.ok) {
        const created = (await createRes.json()) as any;
        cachedWorkspaceIds.driveFolderId = created.id;
        cachedWorkspaceIds.driveFolderUrl =
          created.webViewLink || `https://drive.google.com/drive/folders/${created.id}`;
        await shareFileWithAdminEmail(accessToken, created.id);
      }
    }
  }

  // 2. Spreadsheet
  if (!cachedWorkspaceIds.spreadsheetId) {
    const sheetTitle = 'EduConta_Colegio_BD_2026';
    const q = encodeURIComponent(
      `mimeType = 'application/vnd.google-apps.spreadsheet' and name = '${sheetTitle}' and trashed = false`
    );
    const searchRes = await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name,webViewLink)`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    const searchData = searchRes.ok ? ((await searchRes.json()) as any) : { files: [] };

    if (searchData.files && searchData.files.length > 0) {
      cachedWorkspaceIds.spreadsheetId = searchData.files[0].id;
      cachedWorkspaceIds.spreadsheetUrl =
        searchData.files[0].webViewLink ||
        `https://docs.google.com/spreadsheets/d/${searchData.files[0].id}/edit`;
    } else {
      const createRes = await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          properties: { title: sheetTitle },
          sheets: [
            { properties: { title: 'PADRES_FAMILIAS', gridProperties: { frozenRowCount: 1, columnCount: 30 } } },
            { properties: { title: 'PAGOS_INGRESOS', gridProperties: { frozenRowCount: 1, columnCount: 30 } } },
            { properties: { title: 'GASTOS_EGRESOS', gridProperties: { frozenRowCount: 1, columnCount: 30 } } },
            { properties: { title: 'CUOTAS_PROGRAMADAS', gridProperties: { frozenRowCount: 1, columnCount: 30 } } },
            { properties: { title: 'AUDITORIA_CAMBIOS', gridProperties: { frozenRowCount: 1, columnCount: 30 } } },
            { properties: { title: 'INSTITUCIONES_EDUCATIVAS', gridProperties: { frozenRowCount: 1, columnCount: 20 } } },
          ],
        }),
      });
      if (createRes.ok) {
        const created = (await createRes.json()) as any;
        cachedWorkspaceIds.spreadsheetId = created.spreadsheetId;
        cachedWorkspaceIds.spreadsheetUrl =
          created.spreadsheetUrl ||
          `https://docs.google.com/spreadsheets/d/${created.spreadsheetId}/edit`;
        await shareFileWithAdminEmail(accessToken, created.spreadsheetId);
      }
    }
  }

  return cachedWorkspaceIds;
}

async function syncDatabaseToSheetsViaServiceAccount(db: ServerDatabase) {
  const accessToken = await getServiceAccountToken();
  if (!accessToken) return null;

  const { spreadsheetId } = await ensureServiceWorkspaceResources(accessToken);
  if (!spreadsheetId) return null;

  const familiesRows = (db.families || []).map((f: any) => [
    f.id,
    f.familyCode,
    f.studentName,
    f.studentDni,
    f.gradeSection,
    f.fatherName,
    f.fatherDni,
    f.fatherPhone,
    f.motherName,
    f.motherDni,
    f.motherPhone,
    f.studentShirtSize || '',
    f.studentShortSize || '',
    f.studentHeightCm ?? '',
    f.studentWeightKg ?? '',
    f.fatherShirtSize || '',
    f.fatherShortSize || '',
    f.motherShirtSize || '',
    f.motherShortSize || '',
    f.username || '',
    f.password || '',
    f.email || '',
    f.address || '',
    f.status || 'ACTIVO',
    f.createdAt || '',
  ]);

  const paymentsRows = (db.payments || []).map((p: any) => [
    p.id,
    p.receiptNumber,
    p.date,
    p.familyId,
    p.familyName,
    p.studentName,
    p.gradeSection,
    p.conceptName,
    p.amount,
    p.paymentMethod,
    p.referenceNumber,
    p.voucherDriveUrl || '',
    p.registeredBy,
    p.status,
    p.notes || '',
  ]);

  const expensesRows = (db.expenses || []).map((e: any) => [
    e.id,
    e.date,
    e.category,
    e.description,
    e.supplier,
    e.supplierTaxId,
    e.documentType,
    e.documentNumber,
    e.subtotal,
    e.tax,
    e.totalAmount,
    e.invoiceDriveUrl || '',
    e.registeredBy,
    e.isReconciled ? 'SI' : 'NO',
    e.notes || '',
  ]);

  const quotasRows = (db.quotas || []).map((q: any) => [
    q.id,
    q.name,
    q.category,
    q.amount,
    q.startDate || '',
    q.dueDate,
    q.period,
    q.targetGrade || 'TODOS',
    q.isMandatory ? 'SI' : 'NO',
    q.status || 'ACTIVO',
    q.description || '',
  ]);

  const auditRows = (db.auditLogs || []).map((a: any) => [
    a.id,
    a.timestamp,
    a.userName,
    a.userRole,
    a.action,
    a.entity,
    a.details,
    a.previousValue || '',
    a.newValue || '',
  ]);

  const institutionsRows = (db.institutions || []).map((inst: any) => [
    inst.id,
    inst.code || '',
    inst.name,
    inst.type || 'PRIVADA',
    inst.ugel || '',
    inst.director || '',
    inst.phone || '',
    inst.email || '',
    inst.address || '',
    Array.isArray(inst.levels) ? inst.levels.join(', ') : '',
    inst.academicYear || '2026',
    inst.status || 'ACTIVO',
    inst.createdAt || '',
  ]);

  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchClear`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ranges: [
          'PADRES_FAMILIAS!A2:Z',
          'PAGOS_INGRESOS!A2:Z',
          'GASTOS_EGRESOS!A2:Z',
          'CUOTAS_PROGRAMADAS!A2:Z',
          'AUDITORIA_CAMBIOS!A2:Z',
          'INSTITUCIONES_EDUCATIVAS!A2:Z',
        ],
      }),
    }
  ).catch(() => {});

  const updateRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values:batchUpdate`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: [
          { range: 'PADRES_FAMILIAS!A1', values: [HEADERS.FAMILIAS, ...familiesRows] },
          { range: 'PAGOS_INGRESOS!A1', values: [HEADERS.PAGOS, ...paymentsRows] },
          { range: 'GASTOS_EGRESOS!A1', values: [HEADERS.GASTOS, ...expensesRows] },
          { range: 'CUOTAS_PROGRAMADAS!A1', values: [HEADERS.CUOTAS, ...quotasRows] },
          { range: 'AUDITORIA_CAMBIOS!A1', values: [HEADERS.AUDITORIA, ...auditRows] },
          { range: 'INSTITUCIONES_EDUCATIVAS!A1', values: [HEADERS.INSTITUCIONES, ...institutionsRows] },
        ],
      }),
    }
  );

  if (!updateRes.ok) {
    const err = await updateRes.json().catch(() => ({}));
    throw new Error((err as any)?.error?.message || 'Error escribiendo en Google Sheets desde servidor');
  }

  return cachedWorkspaceIds;
}

async function readLocalDb(): Promise<ServerDatabase | null> {
  try {
    const raw = await fs.readFile(DB_FILE, 'utf-8');
    return JSON.parse(raw) as ServerDatabase;
  } catch {
    return null;
  }
}

async function writeLocalDb(data: ServerDatabase): Promise<void> {
  await fs.mkdir(DB_DIR, { recursive: true });
  await fs.writeFile(DB_FILE, JSON.stringify(data, null, 2), 'utf-8');
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  // Healthcheck endpoint for Render, Railway, Docker & Cloud Run
  app.get('/api/health', (_req, res) => {
    res.status(200).json({
      ok: true,
      status: 'UP',
      service: 'educonta-cloud',
      timestamp: new Date().toISOString(),
    });
  });

  // System & Admin Google status (never exposes secrets)
  app.get('/api/system/status', async (_req, res) => {
    const serviceConfigured = hasServiceAccountConfigured();
    let workspace = { ...cachedWorkspaceIds };

    if (serviceConfigured && (!workspace.spreadsheetId || !workspace.driveFolderId)) {
      try {
        const token = await getServiceAccountToken();
        if (token) {
          workspace = await ensureServiceWorkspaceResources(token);
        }
      } catch (err) {
        console.warn('Service account status check warning:', err);
      }
    }

    const db = await readLocalDb();
    res.json({
      adminGoogleEmail: ADMIN_GOOGLE_EMAIL,
      serviceAccountConfigured: serviceConfigured,
      syncMode: serviceConfigured ? 'SERVER_SERVICE_ACCOUNT' : 'SERVER_SHARED_DB',
      spreadsheetId: workspace.spreadsheetId || db?.googleMeta?.spreadsheetId || null,
      spreadsheetUrl: workspace.spreadsheetUrl || db?.googleMeta?.spreadsheetUrl || null,
      driveFolderId: workspace.driveFolderId || db?.googleMeta?.driveFolderId || null,
      driveFolderUrl: workspace.driveFolderUrl || db?.googleMeta?.driveFolderUrl || null,
      lastSyncedAt: db?.googleMeta?.lastSyncedAt || db?.updatedAt || null,
    });
  });

  // Fetch shared institutional data (for all roles without Google sign-in)
  app.get('/api/data', async (_req, res) => {
    const db = await readLocalDb();
    if (!db) {
      res.json({ initialized: false, data: null });
      return;
    }
    res.json({ initialized: true, data: db });
  });

  // Save/sync institutional data to server store and (if configured) Service Account Google Sheets
  app.post('/api/data/sync', async (req, res) => {
    try {
      const body = req.body as Partial<ServerDatabase>;
      const nowStr = new Date().toLocaleTimeString('es-PE', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });

      const payload: ServerDatabase = {
        institutions: body.institutions || [],
        families: body.families || [],
        quotas: body.quotas || [],
        gradeSections: body.gradeSections || [],
        payments: body.payments || [],
        expenses: body.expenses || [],
        auditLogs: body.auditLogs || [],
        notifications: body.notifications || [],
        announcements: body.announcements || [],
        googleMeta: {
          spreadsheetId: body.googleMeta?.spreadsheetId || cachedWorkspaceIds.spreadsheetId,
          spreadsheetUrl: body.googleMeta?.spreadsheetUrl || cachedWorkspaceIds.spreadsheetUrl,
          driveFolderId: body.googleMeta?.driveFolderId || cachedWorkspaceIds.driveFolderId,
          driveFolderUrl: body.googleMeta?.driveFolderUrl || cachedWorkspaceIds.driveFolderUrl,
          lastSyncedAt: nowStr,
        },
        updatedAt: new Date().toISOString(),
      };

      let sheetSynced = false;
      let workspaceResult = cachedWorkspaceIds;
      if (hasServiceAccountConfigured()) {
        const synced = await syncDatabaseToSheetsViaServiceAccount(payload);
        if (synced) {
          sheetSynced = true;
          workspaceResult = synced;
          payload.googleMeta = {
            ...synced,
            lastSyncedAt: nowStr,
          };
        }
      }

      await writeLocalDb(payload);

      res.json({
        ok: true,
        sheetSynced,
        syncMode: hasServiceAccountConfigured() ? 'SERVER_SERVICE_ACCOUNT' : 'SERVER_SHARED_DB',
        lastSyncedAt: nowStr,
        spreadsheetId: workspaceResult.spreadsheetId,
        spreadsheetUrl: workspaceResult.spreadsheetUrl,
        driveFolderId: workspaceResult.driveFolderId,
        driveFolderUrl: workspaceResult.driveFolderUrl,
      });
    } catch (err: any) {
      console.error('Error in /api/data/sync:', err);
      res.status(500).json({ ok: false, error: err?.message || 'Error al sincronizar datos' });
    }
  });

  // Upload file to Admin's Google Drive via Service Account (when configured)
  app.post('/api/drive/upload', async (req, res) => {
    try {
      if (!hasServiceAccountConfigured()) {
        res.status(400).json({
          ok: false,
          error: 'Cuenta de Servicio no configurada en el servidor.',
        });
        return;
      }

      const { fileName, mimeType, base64Data } = req.body as {
        fileName: string;
        mimeType: string;
        base64Data: string;
      };

      if (!fileName || !base64Data) {
        res.status(400).json({ ok: false, error: 'Datos de archivo incompletos.' });
        return;
      }

      const accessToken = await getServiceAccountToken();
      if (!accessToken) {
        res.status(500).json({ ok: false, error: 'No se pudo obtener token de servicio.' });
        return;
      }

      const { driveFolderId } = await ensureServiceWorkspaceResources(accessToken);
      const metadata: Record<string, any> = { name: fileName };
      if (driveFolderId) metadata.parents = [driveFolderId];

      const cleanBase64 = base64Data.includes(',') ? base64Data.split(',')[1] : base64Data;
      const fileBuffer = Buffer.from(cleanBase64, 'base64');

      const boundary = '-------educonta314159265358979';
      const part1 = Buffer.from(
        `\r\n--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(
          metadata
        )}\r\n--${boundary}\r\nContent-Type: ${mimeType || 'image/jpeg'}\r\n\r\n`,
        'utf-8'
      );
      const part3 = Buffer.from(`\r\n--${boundary}--`, 'utf-8');
      const fullBody = Buffer.concat([part1, fileBuffer, part3]);

      const uploadRes = await fetch(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink,webContentLink',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': `multipart/related; boundary=${boundary}`,
          },
          body: fullBody,
        }
      );

      if (!uploadRes.ok) {
        const err = await uploadRes.json().catch(() => ({}));
        throw new Error((err as any)?.error?.message || 'Error subiendo archivo a Google Drive');
      }

      const uploaded = (await uploadRes.json()) as any;
      await fetch(`https://www.googleapis.com/drive/v3/files/${uploaded.id}/permissions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ role: 'reader', type: 'anyone' }),
      }).catch(() => {});

      res.json({
        ok: true,
        id: uploaded.id,
        name: uploaded.name,
        webViewLink: uploaded.webViewLink || `https://drive.google.com/file/d/${uploaded.id}/view`,
      });
    } catch (err: any) {
      console.error('Error in /api/drive/upload:', err);
      res.status(500).json({ ok: false, error: err?.message || 'Error subiendo archivo' });
    }
  });

  const httpServer = http.createServer(app);

  if (!IS_PROD) {
    const vitePromise = (async () => {
      const { createServer: createViteServer } = await import('vite');
      return createViteServer({
        server: {
          middlewareMode: true,
          hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
        },
        appType: 'spa',
      });
    })();

    vitePromise.catch((err) => {
      console.error('Error initializing Vite middleware:', err);
    });

    app.use(async (req, res, next) => {
      try {
        const vite = await vitePromise;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT} (0.0.0.0:${PORT}, Admin Email: ${ADMIN_GOOGLE_EMAIL})`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
