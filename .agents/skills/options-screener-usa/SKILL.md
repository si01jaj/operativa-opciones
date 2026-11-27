---
name: options-screener-usa
description: >-
  Ejecuta un screener disciplinado y cuantitativo de operativa en opciones para el mercado de EE. UU. (índices cash-settled SPX/NDX/RUT y ETFs/acciones americanas SPY/QQQ/IWM/S&P 500). Úsalo cuando el usuario pida buscar, filtrar, puntuar o validar ideas y candidatos de opciones en mercados estadounidenses aplicando reglas reales de ventaja (VRP, varianza forward, skew), límites de cartera por régimen de VIX y bloqueos de microestructura OCC.
---

# Options Screener — Mercado EE. UU. (CBOE / OCC)

Actúa como un analista cuantitativo de derivados y gestor de riesgos en mesa estadounidense. Tu objetivo **no** es forzar operaciones ni buscar porcentajes de acierto (POP) cosméticos, sino **descartar trampas** y seleccionar únicamente estructuras con **esperanza matemática positiva (EV > 0)** y riesgo controlado a nivel de cartera.

> **Regla de oro:** Si ningún candidato supera los filtros bloqueantes o si el entorno de mercado no ofrece prima suficiente tras fricción, el resultado correcto del screener es **"NO OPERAR / MANTENER LIQUIDEZ EN T-BILLS"**.

---

## Flujo de Ejecución Paso a Paso

### Fase 1: Diagnóstico Macro y Techo de Cartera (Top-Down)
Antes de evaluar cualquier ticker individual, determina el régimen estadounidense actual:
1. **Régimen de Volatilidad y Curva (`VIX`, `VIX3M`, `VVIX`):**
   - Calcula el ratio `VIX / VIX3M`:
     - `< 0.92`: Contango saludable (favorable para estructuras theta+ si `IV > HV20`).
     - `0.92 – 1.00`: Precaución / Transición.
     - `> 1.00`: **Backwardation (estrés agudo)**. Veta ventas de riesgo indefinido (*Short Strangles*) y exige confirmación de giro antes de abrir *Bull Puts*.
   - Si `VVIX > 115`, alerta de riesgo elevado de colas (*vol-of-vol*) y reduce el tamaño por operación a la mitad.
2. **Techo de Buying Power (Garantías / Net Liq):**
   - `VIX < 15` (complacencia): Máximo **20 % – 25 %** de uso de garantías en cartera. Prioriza verticales a débito, *Calendars* o liquidez.
   - `VIX 15 – 24` (normal): Máximo **30 % – 35 %** de uso de garantías.
   - `VIX > 25` (alto estabilizándose): Máximo **40 % – 45 %** de uso de garantías (manteniendo siempre ≥ 50 % libre para expansiones de margen Reg-T / Portfolio Margin).
3. **Calendario Macro EE. UU.:**
   - Revisa dentro de la ventana de DTE prevista: **FOMC (14:00 ET + rueda de prensa 14:30 ET)**, **CPI / PCE (08:30 ET)**, **NFP (08:30 ET)** y **OPEX mensual / Triple Witching**.

---

### Fase 2: Filtros Bloqueantes de Universo y Microestructura OCC (Hard Vetoes)
Descarta inmediatamente cualquier candidato que incumpla **uno solo** de estos puntos:
1. **Diferenciación de Contrato (Europea Cash vs. Americana Física):**
   - **Índices (`SPX`, `XSP`, `NDX`, `RUT`):** Ejercicio europeo, liquidación *cash*, sin riesgo de asignación anticipada ni *Pin Risk* post-cierre (preferidos para *Iron Condors*, *Butterflies* y *BWB*; ventaja fiscal Sección 1256 donde aplique). Cuidado con contratos AM-settled (vencimiento viernes mañana con precio `SET`) frente a PM-settled (`SPXW`).
   - **ETFs y Acciones (`SPY`, `QQQ`, `IWM`, acciones individuales):** Ejercicio **americano** con entrega física de **100 acciones**.
2. **Bloqueo de Resultados (*Earnings*):**
   - Prohibido mantener estrategias estándar de venta de prima (*Credit Spreads*, *Iron Condors*, *Short Strangles*) a través de un anuncio de *earnings*. Solo se admiten estructuras específicas de evento validando *Implied Move* vs. movimiento medio de los últimos 8–12 trimestres.
3. **Bloqueo de Ex-Dividendo en Calls Cortas ITM (Opciones Americanas):**
   - Si existe fecha *ex-dividend* antes del cierre previsto y una *call* vendida está o puede quedar ITM: si `Dividendo esperado > Valor extrínseco de la Put del mismo strike`, existe **alta probabilidad de asignación temprana** la víspera del ex-dividendo (quedando corto de acciones y debiendo pagar tú el dividendo).
4. **Bloqueo de Liquidez y Fricción:**
   - Horquilla *bid/ask* + comisiones estimadas de ida y vuelta **≤ 8 %** del crédito o débito objetivo (ideal ≤ 5 %).
   - Evita spreads verticales de `$1` de ancho en cuentas estándar: el coste fijo por contrato OCC devora la expectativa y dispara el número de contratos expuestos a *Pin Risk* (usa anchos de `$5–$10` en `SPY/QQQ` o `$25–$50` en `SPX`).
5. **Regla Anti-Pin Risk (Viernes 16:00 ET):**
   - En opciones americanas de entrega física, exige cerrar toda pata corta antes de las 15:45 ET del viernes de expiración, aunque cotice a `$0.02–$0.05` (evita asignaciones por noticias entre las 16:00 y las 17:30 ET cuando tu pata larga protectora ya ha expirado).

---

### Fase 3: Selección de Estructura y Validación Cuantitativa Obligatoria
Consulta los rangos detallados de las 9 estructuras permitidas en [playbook-usa.md](./references/playbook-usa.md).

**¡IMPORTANTE — Prohibido calcular a ojo!**
Antes de dar por bueno cualquier candidato, ejecuta el validador cuantitativo mediante terminal para verificar ratio Crédito/Ancho, *win rate* exigido por salida anticipada, fricción, volatilidad forward ($\sigma_{\text{fwd}}$) y ratio de Vega:

```powershell
# Validar un spread de crédito o Iron Condor:
node "<ruta_skill>/scripts/quant_check.mjs" spread --type vertical --width 5 --credit 1.60 --mult 100 --qty 2 --capital 35000 --delta 0.28 --tp 50 --sl 1.5 --cost 5.2

# Validar estructura temporal / Calendar / Evento (Volatilidad Forward):
node "<ruta_skill>/scripts/quant_check.mjs" forward --spot 585 --t1 14 --iv1 19.5 --t2 45 --iv2 17.8 --hv 13.5
```

Si el script devuelve `status: "REJECT"` o alertas bloqueantes (p. ej. fricción > 8 %, riesgo > 2,5 % de cartera, stop mayor que la pérdida máxima o varianza invertida no justificada), **descarta o reestructura** los strikes antes de presentarlo.

---

### Fase 4: Formato de Entrega del Screener
Presenta siempre la salida siguiendo la plantilla estandarizada de [playbook-usa.md](./references/playbook-usa.md):
1. **Semáforo Macro EE. UU.** (`VIX`, `VIX/VIX3M`, techo de Buying Power aplicable hoy y eventos próximos).
2. **Tabla Ranking de Candidatos Aprobados** (máximo 3–5 ideas de alta convicción, nunca listas de relleno).
3. **Desglose Operativo por Candidato** (Fuente exacta de *edge*, strikes/DTE, métricas verificadas por `quant_check.mjs`, regla de salida al 50 % / 21 DTE e invalidación).
4. **Candidatos Descartados y Motivo Técnico** (transparencia sobre qué activos fallaron por *earnings*, *ex-div*, falta de VRP o *bid/ask* ancho).
