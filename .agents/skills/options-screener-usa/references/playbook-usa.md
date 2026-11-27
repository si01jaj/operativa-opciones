# Referencia Operativa — Screener EE. UU.

## 1. Mapa de Selección de las 9 Estructuras

| Régimen Direccional | Volatilidad / Curva | Estructura Preferida | DTE Ref. | Criterio Cuantitativo Clave |
| :--- | :--- | :--- | :--- | :--- |
| **Alcista** | IV Baja (`IVP < 30`, `IV ≈ HV20`) | **Call Debit Spread** o **Diagonal Call (PMCC)** | 35–60 DTE | Débito ≤ 40–50 % del ancho; en PMCC: débito total < ancho entre strikes. |
| **Alcista / Neutral-Alcista** | IV Media/Alta (`IVP > 35`, `IV > HV20`) | **Bull Put Spread** o **Put BWB (Broken-Wing Butterfly)** | 30–50 DTE | Bull Put: `|Δ|` corto 0,20–0,30, crédito ~25–35 % del ancho. Put BWB: entrada a crédito neto (0 riesgo al alza). |
| **Lateral / Rango** | IV Baja (`IVP < 25`) | **Calendar Spread ATM** (sin eventos) o **T-Bills** | 30 / 60 DTE | Comprobar $\sigma_{\text{fwd}}$; prohibido sobreapalancar Iron Condors en mínimos de VIX. |
| **Lateral / Rango** | IV Media/Alta (`IVP > 45`, `IV > HV20`) | **Iron Condor** (`SPX`/`SPY`/`QQQ`/`IWM`) o **Short Strangle** | 35–55 DTE | Condor: `|Δ|` 0,15–0,20 por lado. Strangle: solo cuentas amplias con estrés (−10 % + pico IV) ≤ 1,5 %–2 %. |
| **Bajista** | IV Baja (`IVP < 30`, skew moderado) | **Put Debit Spread** o **Put Backspread (-1/+2)** | 35–60 DTE | Si cae, suma `Δ` y expansión de `ν`. En Backspread vigilar el valle de máxima pérdida en el strike comprado. |
| **Bajista** | IV Alta (`IVP > 50`, put skew caro) | **Bear Call Spread** o **Put BWB direccional** | 30–45 DTE | Evita comprar puts desnudas infladas; vigila rebotes violentos (*bear market rallies*). |
| **Pre-Evento / Catalizador** | Implied Move < Histórico (8–12Q) | **Long Straddle / Strangle** cercano al dinero | 21–45 DTE | Prohibido usar 90 DTE buscando gamma. Definir antes de entrar si se cierra *antes* del anuncio o en `T+1`. |
| **Pánico / Backwardation** | `VIX > VIX3M`, `IVP > 80` | **Liquidez** / **Put Backspread** / **Bull Put pequeño tras suelo** | 30–45 DTE | Prohibido *Ratio Frontal 1×2* corto de puts sin ala protectora y *Short Strangles* sin techo. |

---

## 2. Reglas Críticas contra Errores Clásicos del Retail en EE. UU.

1. **`Crédito / Ancho ≠ Delta corto`:** No exijas un 33 % de crédito vendiendo delta `0,16`. El ratio crédito/ancho se sitúa entre el delta corto y el delta largo (ajustado por *skew*).
2. **Win Rate de salida anticipada vs. vencimiento:** Cerrar ganadores al `50 %` y cortar pérdidas a `1,5×` exige **≥ 75 % de aciertos** antes de costes, no `1 − Crédito/Ancho`.
3. **Gestión de riesgo definido vs. indefinido:**
   - En **riesgo definido** (*Verticals*, *Iron Condors*, *BWB*): dimensiona pequeño en la entrada (`1 % – 2 %` de la cartera de pérdida máxima) y gestiona al **50 % del crédito** o **21 DTE**. No pongas órdenes *stop-market* automáticas sobre el *mark* (los barridos de horquilla en la apertura de las 09:30 ET te sacarán en el peor precio).
   - En **riesgo indefinido** (*Short Strangle*): obligatorio plan de defensa mecánico (rolar lado no probado por crédito neto) y límite duro de pérdida/estrés (~`1,5×–2×` crédito).
4. **AM-Settled vs. PM-Settled en `SPX`:** Prefiere vencimientos **PM-settled (`SPXW`)** para evitar la sorpresa del cálculo `SET` del viernes por la mañana con precios de apertura de los 500 componentes.

---

## 3. Rúbrica de Puntuación de Candidatos (0 a 100 pts)

Solo pasan al informe final candidatos con **≥ 70 puntos** y **0 bloqueantes activos**:
- **Ventaja de Volatilidad / Precio (0–35 pts):** Magnitud de `IV − HV20` (para venta) o descuento frente a movimiento histórico (para compra), coherencia de $\sigma_{\text{fwd}}$ y *skew* a favor de la estructura.
- **Calidad de Liquidez OCC (0–25 pts):** Peaje total de fricción (`< 4 %` = 25 pts; `4–8 %` = 15 pts; `> 8 %` = Veto), profundidad en el *mid* y volumen abierto.
- **Alineación Técnica y Ausencia de Minas (0–20 pts):** Distancia de strikes cortos respecto a soportes/resistencias institucionales y limpieza del calendario (*earnings*, *ex-div*, Fed).
- **Eficiencia de Capital y Cartera (0–20 pts):** Asimetría beneficio/riesgo tras costes, aportación a `β-Delta` de cartera (bonifica si diversifica o neutraliza sesgo existente) y respeto del techo de *Buying Power*.

---

## 4. Plantilla de Salida Estandarizada

```markdown
### 🇺🇸 Diagnóstico de Régimen EE. UU.
- **Volatilidad:** VIX `XX.X` | VIX3M `XX.X` (Ratio `X.XX` — Contango/Backwardation) | Techo BP recomendado: `XX%`
- **Eventos clave en ventana (≤ 45d):** [FOMC / CPI / NFP / OPEX]

### 🏆 Candidatos Seleccionados
| # | Ticker (Estilo) | Estrategia | DTE | Strikes | Crédito/Débito | Riesgo Máx (% Cartera) | WR Exigido (TP 50%) | Fricción | Score |
|---|---|---|---|---|---|---|---|---|---|

### 🔍 Ficha Operativa por Candidato
- **Tesis y Fuente de Ventaja (Edge):** ...
- **Validación Cuantitativa (`quant_check`):** Crédito/Ancho `XX%` | Vol Forward `XX%` | VRP `+X.X pts`
- **Verificación OCC (Earnings / Ex-Div / Pin Risk):** ...
- **Plan de Ejecución y Salida:** Entrada combo límite @ `$X.XX` | TP `50%` o salida `21 DTE` | Invalidación: ...

### 🚫 Descartados por Control de Riesgo
- **Ticker:** Motivo exacto del veto (ej. Earnings en 11 días / Fricción 11.4% / Call ITM con Ex-Div el jueves).
```
