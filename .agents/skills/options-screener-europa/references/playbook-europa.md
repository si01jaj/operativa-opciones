# Referencia Operativa — Screener Europa (Eurex / MEFF)

## 1. Especificaciones Clave de Contratos Europeos

| Subyacente | Código / Cámara | Mult. | Tipo de Índice / Activo | Ejercicio / Liquidación | Hora Vencimiento (3.er Viernes) | Liquidez Típica |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **Euro Stoxx 50** | `OESX` (Eurex) | `10 €` | Price Index (resta div.) | Europeo · Cash | **12:00 CET** | Muy Alta (Estrella UE) |
| **DAX** | `ODAX` (Eurex) | `5 €` | Total Return (reinvierte div.) | Europeo · Cash | **13:00 CET** | Alta |
| **Mini-DAX Option** | `OGDX` (Eurex) | `1 €` | Total Return | Europeo · Cash | **13:00 CET** | Media (vigilar horquilla) |
| **Stoxx Europe 600** | `OXXP` (Eurex) | `50 €` | Price Index | Europeo · Cash | **12:00 CET** | Media-Baja en alas lejanas |
| **Mini-IBEX 35** | `FIEM` (MEFF) | `1 €` | Price Index (resta div.) | Europeo · Cash | **16:45–17:00 CET** | Baja fuera del front month |
| **Acciones UE** (`ASML`, `SAP`, `SAN`, `ITX`) | Eurex / MEFF | `100 acc.` | Renta Variable | **Americano** · Entrega Física | Tarde cierre local | Variable (exigir horquilla ≤ 5%) |

> **Regla crítica de valoración ATM en Europa:** En `OESX` (sobre todo en los vencimientos que cruzan abril–mayo), fija el centro ATM mirando la cotización del **futuro `FESX` de ese mismo vencimiento**, jamás el índice contado `SX5E`, ya que el descuento de dividendos anuales desplaza decenas de puntos el verdadero equilibrio forward.

---

## 2. Selección de las 9 Estructuras Adaptada a Europa

| Escenario | Entorno `VSTOXX` | Estructuras Óptimas en Europa | Notas Específicas Eurex / MEFF |
| :--- | :--- | :--- | :--- |
| **Alcista suave** | `VSTOXX < 15` (IV barata) | **Call Debit Spread** (`OESX`/`ODAX`) · **Diagonal Call** | En `ODAX` con tipos BCE > 2 %, verifica Theta neta si el precio rebasa el strike corto. |
| **Alcista / Estabilización** | `VSTOXX 16–26`, `IV > HV20` | **Bull Put Spread** · **Put Broken-Wing Butterfly (BWB)** | En `OESX` usa alas de `50` a `150` pts (`500 €` a `1.500 €` nominales) para diluir comisiones por contrato. |
| **Lateral / Rango** | `VSTOXX` bajo (`< 14`) | **Calendar ATM** (`OESX`) o **Liquidez remunerada EUR** | Evita `MEFF` para *Calendars*: el segundo vencimiento suele tener *bid/ask* demasiado abierto. |
| **Lateral con Prima** | `VSTOXX > 18` en contango | **Iron Condor** (`OESX`) · **Short Strangle** (cuentas > 50k €) | Centra los strikes sobre el futuro `FESX`, no sobre el contado. Cierra al 50 % o a 21 DTE. |
| **Bajista desde calma** | `VSTOXX < 15` | **Put Debit Spread** · **Put Backspread (-1/+2)** | Excelente asimetría en Europa ante shocks geopolíticos o bancarios cuando el seguro aún está barato. |
| **Bajista activo** | `VSTOXX > 22`, skew alto | **Bear Call Spread** · **Put BWB** | En índices el sesgo secular alcista exige menor tamaño en *Bear Calls* que en *Bull Puts*. |
| **Evento BCE / Macro** | Implied Move bajo vs. histórico | **Long Straddle / Strangle** (21–40 DTE) | Valida que no exista reunión de la Fed o IPC EE. UU. distorsionando el cálculo de varianza forward. |
| **Crash / Backwardation** | `VSTOXX > FVS1` (`> 28`) | **Paciencia** · **Put Backspread** · **Bull Put reducido tras suelo** | Prohibido *Ratio Frontal 1×2* desnudo; Prisma elevará garantías intradía de forma agresiva. |

---

## 3. Rúbrica de Puntuación Europea (0 a 100 pts)

Umbral mínimo de aprobación: **≥ 70 puntos** y **0 bloqueantes activos**:
- **Prima de Volatilidad y Estructura Forward (0–35 pts):** Diferencial `IV − HV20`, lectura limpia de $\sigma_{\text{fwd}}$ y aprovechamiento del *put skew* europeo.
- **Ejecutabilidad Eurex/MEFF (0–25 pts):** Fricción total ida y vuelta `≤ 8 %` (ideal `≤ 5 %` en `OESX` durante horario líquido 09:30–17:15 CET).
- **Control de Dividendos, Tipos y Pesos Pesados (0–20 pts):** Alineación con el futuro de referencia, ausencia de resultados de megacaps (`ASML`/`SAP`) o ex-dividendo en acciones americanas.
- **Riesgo de Cartera y Margen Prisma (0–20 pts):** Pérdida máxima o escenario estresado (−10 % índice + duplicación `VSTOXX`) dentro del `1,5 % – 2,5 %` del capital y uso total de garantías dentro del techo por régimen.

---

## 4. Plantilla de Salida Estandarizada

```markdown
### 🇪🇺 Diagnóstico de Régimen Europeo
- **Volatilidad:** VSTOXX `XX.X` | Curva `FVS1/FVS2`: [Contango / Backwardation] | Techo Garantías Prisma: `XX%`
- **Calendario (BCE + Solapamiento EE. UU. 14:30 CET):** ...

### 🏆 Candidatos Aprobados (en EUR)
| # | Activo (Cámara / Mult.) | Ref. Futuro | Estrategia | DTE | Strikes | Créd./Déb. (€) | Riesgo Máx (% Cartera) | WR Exigido (TP 50%) | Fricción | Score |
|---|---|---|---|---|---|---|---|---|---|---|

### 🔍 Ficha Operativa por Candidato
- **Tesis y Fuente de Ventaja (Edge):** ...
- **Validación Cuantitativa (`quant_check`):** Crédito/Ancho `XX%` | Vol Forward `XX%` | Ratio Vega `X.XX×`
- **Chequeo Técnico Europeo:** [Price vs Total Return / Dividendos Mayo / Ejercicio Europeo vs Americano / Hora liquidación]
- **Plan de Ejecución y Salida:** Orden combo limitada en horario Xetra/Eurex | TP `50%` o `21 DTE` | Invalidación: ...

### 🚫 Descartados por Control de Riesgo
- **Activo:** Motivo técnico (ej. Horquilla en Mini-IBEX consume 14% del crédito / Resultados ASML en 4 días / Ex-dividendo acción).
```
