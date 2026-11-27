# 📊 Operativa en Opciones — Screener Euro Stoxx 50 (`OESX`) & Playbook Web

Aplicación web autónoma en **Node.js (>= 20) sin dependencias externas** que combina:
1. **Screener Cuantitativo EOD (`OESX` por defecto, `ODAX` opcional):** descarga cierres oficiales de Eurex (`dSettle`), `VSTOXX` (`V2TX` + futuros `FVS`) e histórica de contado, calcula IV/Greeks/Skew/Volatilidad Forward con **Black-76** y evalúa estructuras adaptadas a cuenta de **45.000 €**.
2. **Playbook & Calculadoras (`/manual`):** manual de reglas operativas, matriz de regímenes, 9 fichas de estrategias, calculadoras de EV/Vol Forward y checklist pre-trade bloqueante.
3. **Skills para LLM (`.agents/skills/`):** reglas separadas para EE. UU. (`options-screener-usa`) y Europa (`options-screener-europa`).

---

## 1. Subir el proyecto a GitHub (desde tu PC)

Crea primero un repositorio vacío (recomendado **Privado**) en GitHub y ejecuta desde `D:\Antigravity\operativa-opciones`:

```powershell
cd D:\Antigravity\operativa-opciones
git branch -M main
git remote add origin https://github.com/TU_USUARIO/operativa-opciones.git
git push -u origin main
```

---

## 2. Despliegue en tu VPS (Ubuntu / Debian)

### Opción A — Directo con Node.js + `systemd` (la más ligera)

```bash
# En el VPS (requiere Node.js 20 o 22):
sudo mkdir -p /opt/operativa-opciones
sudo chown -R $USER:$USER /opt/operativa-opciones
git clone https://github.com/TU_USUARIO/operativa-opciones.git /opt/operativa-opciones
cd /opt/operativa-opciones

cp .env.example .env
# Edita .env si quieres ajustar CAPITAL, PORT o activar AUTH_USER / AUTH_PASS
nano .env

# Permisos para el usuario del servicio y alta en systemd:
sudo chown -R www-data:www-data /opt/operativa-opciones
sudo cp deploy/opciones-screener.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now opciones-screener
sudo systemctl status opciones-screener
```

### Opción B — Con Docker Compose

```bash
git clone https://github.com/TU_USUARIO/operativa-opciones.git /opt/operativa-opciones
cd /opt/operativa-opciones
cp .env.example .env
docker compose up -d --build
```

El servidor escucha **únicamente en `127.0.0.1:3080`** para que nadie pueda entrar saltándose Cloudflare.

---

## 3. Exponer vía Cloudflare Tunnel (`cloudflared`)

En tu archivo de configuración del túnel (habitualmente `/etc/cloudflared/config.yml`), añade la regla de entrada para tu subdominio antes del catch-all `http_status:404`:

```yaml
ingress:
  # ... tus otras apps ...
  - hostname: opciones.tudominio.com
    service: http://127.0.0.1:3080
  - service: http_status:404
```

*(Si gestionas el túnel desde el panel web **Cloudflare Zero Trust → Networks → Tunnels**, añade un **Public Hostname** con dominio `opciones.tudominio.com` apuntando a `HTTP` → `127.0.0.1:3080`).*

Reinicia el túnel si usas archivo local:

```bash
sudo systemctl restart cloudflared
```

### Seguridad recomendada
- **Opción 1 (ideal):** Crea una política en **Cloudflare Zero Trust → Access → Applications** para `opciones.tudominio.com` permitiendo solo tu email con código OTP o Google.
- **Opción 2 (integrada en la app):** Descomenta `AUTH_USER` y `AUTH_PASS` en `.env` para activar HTTP Basic Auth automática en todas las rutas salvo `/health`.

---

## 4. Actualización automática y uso diario

- El servidor ejecuta automáticamente una actualización EOD a las **19:00 CET** de lunes a viernes (`AUTO_REFRESH_HOUR_CET=19`).
- También puedes pulsar **"Actualizar Eurex ahora"** en la web o cambiar el capital al vuelo y pulsar **"Recalcular con caché"**.
- Para actualizar el código en el VPS tras futuros cambios:
  ```bash
  cd /opt/operativa-opciones && git pull && sudo systemctl restart opciones-screener
  ```
