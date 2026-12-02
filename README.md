# EduConta Cloud — Sistema de Tesorería y Gestión Escolar

Aplicación web full-stack (React + Vite + Express + TypeScript) para administración de colegios/instituciones educativas, grados y secciones, padrón de padres, cobros, gastos, comprobantes y portal familiar, con respaldo en servidor central y sincronización con Google Sheets y Google Drive.

---

## Requisitos Previos

- **Node.js 22 o superior** (el proyecto incluye `.nvmrc`, `.node-version` y `engines.node >= 22.0.0` para ejecución directa de `server.ts`).
- **npm 10+**

---

## 1. Subir el Proyecto a GitHub

Desde la carpeta raíz del proyecto:

```bash
git init
git add .
git commit -m "Versión inicial de EduConta Cloud lista para producción"
git branch -M main
git remote add origin https://github.com/TU_USUARIO/TU_REPOSITORIO.git
git push -u origin main
```

> El archivo `.gitignore` ya protege `.env`, `node_modules/`, `dist/` y `data/` para que no se suban secretos ni archivos compilados.

---

## 2. Ejecución en Local

1. Copia `.env.example` a `.env` y ajusta tus variables si lo deseas:
   ```bash
   cp .env.example .env
   ```
2. Instala las dependencias:
   ```bash
   npm install
   ```
3. Inicia en modo desarrollo (puerto `3000`):
   ```bash
   npm run dev
   ```
4. Para probar en modo producción local:
   ```bash
   npm run build
   NODE_ENV=production npm start
   ```

---

## 3. Despliegue Automático desde GitHub

El repositorio incluye archivos listos para desplegar sin configuración adicional:

### Opción A: Render (`render.yaml` o New Web Service)
1. Crea un **Blueprint** (recomendado, lee `render.yaml` automáticamente) o un **New Web Service** en [Render](https://render.com) conectado a tu repositorio de GitHub.
2. Si usas **New Web Service** manual, verifica estos comandos:
   - **Runtime:** `Node`
   - **Build Command:** `npm install --include=dev && npm run build` (o `bun install && bun run build`)
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
3. En **Environment Variables**, agrega:
   - `NODE_VERSION`: `22`
   - `ADMIN_GOOGLE_EMAIL`: `bjshupingahua@unsm.edu.pe`
   - `VITE_ADMIN_GOOGLE_EMAIL`: `bjshupingahua@unsm.edu.pe`
   - Opcional (sincronización automática en segundo plano con Google Sheets/Drive): `GOOGLE_CLIENT_EMAIL`, `GOOGLE_PRIVATE_KEY`, `GOOGLE_SPREADSHEET_ID`, `GOOGLE_DRIVE_FOLDER_ID`

### Opción B: Railway (`railway.json`)
1. Crea un nuevo proyecto en [Railway](https://railway.app) → **Deploy from GitHub repo**.
2. Railway leerá `railway.json` y `.node-version` automáticamente.
3. Configura las variables de entorno en la pestaña **Variables**.

### Opción C: Docker / Google Cloud Run (`Dockerfile`)
```bash
docker build -t educonta-cloud .
docker run -p 3000:3000 --env-file .env educonta-cloud
```

---

## 4. Credenciales de Acceso Iniciales

- **Administrador General:** usuario `admin` / contraseña `Adm123`
- **Tesorería:** usuario `tesoreria` / contraseña `Teso123`
- **Directiva:** usuario `directiva` / contraseña `Dir123`
- **Padres de Familia:** DNI del alumno o usuario familiar (ej. `quispe.mateo`) / contraseña `Familia123`
