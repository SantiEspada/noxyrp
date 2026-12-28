# Mini Pryxon

Convierte un guion técnico en PDF en un storyboard con continuidad visual, lógica espacial y control de producción de un plano a otro. El proyecto principal está montado sobre el guion oficial de la prueba (**«El andén»**, 5 planos).

![Comparación: arriba solo fichas y texto del guion; abajo con libro de continuidad, planta 2D y revisor](entrega/comparacion.jpg)

*Arriba: método directo (solo fichas y texto del guion). Abajo: Mini Pryxon con libro de continuidad, planta 2D y revisor automático. Mismas fichas y mismo motor.*

Entregables incluidos: [storyboard en PDF](entrega/storyboard.pdf) · [vídeo demo (Google Drive)](https://drive.google.com/file/d/160raHozd8dWJTvHewibAnECkcSyRHZUm/view?usp=sharing)

---

## Arrancar

Requisitos: **Node 22.13 o superior** (y `ffmpeg` instalado si quieres exportar la animática en MP4).

```bash
npm install
npm run demo          # compila la interfaz React y abre el proyecto de ejemplo, sin clave de API
```

Para generar proyectos nuevos o editar/animar planos con tus claves:

```bash
cp .env.example .env  # añade OPENAI_API_KEY, GEMINI_API_KEY o ambas
npm start             # http://localhost:3000 (sube cualquiera de los PDF de guion/)
```

Guiones propios incluidos en `guion/` para probar distintos estilos: [la-gasolinera.pdf](guion/la-gasolinera.pdf) (thriller nocturno fotorrealista) y [domingo-productivo.pdf](guion/domingo-productivo.pdf) (animación *cel-shaded* lofi).

Otros comandos útiles:

```bash
npm test              # 32 pruebas unitarias (continuidad, geometría, reparación, caché y costes)
npm run check         # comprobación estricta de tipos (backend + frontend React)
npm run cli -- status # CLI para automatizar ingesta, fichas, planos, vídeo y animática
```

---

## Cómo resuelvo la coherencia y la continuidad

Pasar una imagen de referencia resuelve bastante bien rostros y vestuario, pero **no resuelve ni el espacio ni lo que cambia durante la escena** (objetos que se guardan o se rompen, luz, orientación de vehículos, saltos de eje). Por eso el sistema separa los datos de la generación en cuatro piezas:

1. **Fichas canónicas y derivadas por estado** (`src/pipeline.ts`). Se genera una hoja de referencia por personaje, objeto y vista única del lugar vacío. Los detalles que el guion revela tarde se aplican desde el plano 1 (los guantes de Elena solo se nombran en el plano 4, pero aparecen en su ficha). Cuando un objeto cambia de estado físico de forma permanente (`stateKey`, p. ej. una taza rota), se deriva una ficha específica desde la original. El director aprueba las fichas antes de gastar en planos.
2. **Libro de continuidad determinista** (`src/continuity.ts`). El LLM no redacta prompts: extrae *hechos y cambios* («plano 4: la carta entra en el bolsillo lateral»). El código los arrastra plano a plano y sabe qué es verdad en cada uno. De la misma estructura salen el prompt y las preguntas del revisor.
3. **Planta de rodaje 2D** (`src/staging.ts`). Personajes, objetos grandes y cámaras tienen coordenadas en metros y cota aproximada (`ground` / `mid` / `overhead`, para no forzar un reloj de techo dentro de un primer plano). Con geometría sencilla se proyectan los lados en cuadro, la dirección de mirada (raccord de miradas), hacia dónde apunta un vehículo en pantalla, si una cámara salta el eje de 180° y qué vistas del lugar conviene reutilizar (evitando el efecto espejo en giros de 90°).
4. **Revisor, diagnóstico y reparador «ciego»** (`src/review.ts`, `src/repair.ts`). Cada toma se valida con preguntas concretas de sí/no sacadas del libro. Si algo falla, el supervisor decide si el error viene de la imagen, del libro o de una ficha:
   - **Si falla la imagen**, redacta una orden visual concreta en positivo en lugar de repetir la pregunta. Si editar no mejora, el segundo intento parte de cero desde las fichas. Un fallo que pasa a `no_visible` no cuenta como arreglado (`improves()`).
   - **Si falla el libro**, lo repara otra llamada que **no ve la imagen** para que el libro nunca se adapte a una toma mala. El código rechaza citas que no existan en el guion o cambios que creen contradicciones nuevas.
   - **Al final** se comparan todos los planos entre sí para cazar fallos de raccord cross-shot.

---

## Pensado para quien lo usa (director, productora, agencia)

La interfaz en **React + TypeScript** (`web/src/`) está diseñada como herramienta de preproducción:

- **Aprobar antes de gastar:** fichas organizadas en *Reparto · Localizaciones · Atrezzo · Estados derivados*, con edición inline y regeneración individual.
- **Edición dirigida con anotaciones visuales sobre el fotograma:** en el editor de cada plano puedes dibujar un **recuadro, flecha o punto** directamente sobre la imagen y añadir una nota de dirección («más cerrado», «que mire a la izquierda»). Las marcas se traducen a coordenadas espaciales precisas sin manchar el fotograma.
- **Cambiar una referencia sin romper el resto:** cada ficha y toma guarda una huella (`fingerprint`) de sus dependencias. Al cambiar el abrigo granate de Elena por una chaqueta verde, solo se marcan y actualizan los planos 1, 2, 4 y 5 (edición incremental), sin tocar el plano de Tomás (~0,33 $).

![Los cinco planos tras cambiar el abrigo granate por una chaqueta verde](entrega/cambio-de-chaqueta.jpg)

- **Planta interactiva y libro editable:** puedes arrastrar cámaras, puntos de mira y personajes en la planta 2D viendo al instante cómo cambian los lados y avisos de eje, editar estados inline y **aplicar o descartar con un clic** las propuestas del supervisor o posibles falsos positivos del revisor.
- **Presupuesto transparente:** coste visible por plano en el storyboard y desglose en barra superior (*Fichas / Planos / Revisión / Vídeo*). Incluye **caché por hash de entradas** para no pagar dos veces al repetir pruebas.
- **Vídeo por plano y exportación para cliente:** pestaña `Imagen | Vídeo` por plano (Image-to-Video con primer y último fotograma opcional), **modal de exportación PDF configurable** (portada con biblia visual + 1, 2 o 4 planos por página) y **animática MP4** generada con `ffmpeg`.

---

## Cómo está montado

```
PDF ─ ingest ─> guion + planta ─ continuity + staging ─> hechos por plano
                                                          ├─ prompts ─> ImageModel (+ caché) ─> toma
                                                          ├─ checks  ─> revisor ─> diagnose / repair
                                                          └─ vídeo   ─> VideoModel / animática MP4
```

| Módulo | Responsabilidad |
|---|---|
| `src/schema.ts` | Esquemas Zod y tipos del guion, libro, tomas, anotaciones y clips de vídeo |
| `src/ingest.ts` | Lectura del PDF y bucle de validación estructural y de contradicciones |
| `src/continuity.ts` | Arrastre determinista de estados, cota vertical y generación de preguntas de control |
| `src/staging.ts` | Proyección 2D de cámara, raccord de miradas, orientación, salto de eje y vistas del lugar |
| `src/prompts.ts` | Construcción determinista de prompts (fichas, estados, planos, edición anotada y vídeo) |
| `src/review.ts`, `src/repair.ts` | Revisión pregunta a pregunta, diagnóstico, raccord cross-shot y reparación ciega del libro |
| `src/pipeline.ts` | Orquestación de fichas, planos, actualización selectiva, vídeo y desglose de costes |
| `src/export.ts` | Montaje de animática MP4 (`ffmpeg`) mezclando clips de vídeo y fotogramas fijos |
| `src/store.ts` | SQLite nativo de Node con actualizaciones atómicas (`BEGIN IMMEDIATE`) y caché por hash de entradas |
| `src/models/` | Adaptadores intercambiables (`ImageModel`, `VideoModel`, `ask`) para OpenAI y Gemini |
| `src/server.ts`, `web/src/` | API REST en Hono + interfaz React + TypeScript compilada con Vite |

### Decisiones técnicas clave

- **Modelos intercambiables:** `ImageModel` y `VideoModel` definen contratos mínimos en `src/models/types.ts`. En *Ajustes* se eligen por separado imagen, vídeo, lector, revisor y supervisor, con un botón de **familia cruzada** (p. ej. generación OpenAI + revisión Gemini) para reducir puntos ciegos compartidos.
- **GPT 2.5 Sunburst por defecto:** coincide con la portada del guion y con el motor mostrado en la demo de Pryxon; incluye también adaptadores para **GPT 2.6 Sunburst**, **Gemini 3 Pro**, **Nano Banana 3** y **Gemini Omni 1.2 Flash** (vídeo).
- **SQLite integrado de Node + caché local:** varios proyectos, ajustes y caché de generación sin servicios externos ni Docker. Las claves viven exclusivamente en `.env`.
- **Sin LoRA por personaje:** para una secuencia de 4–6 planos, las hojas multivista mantienen la identidad en segundos y permiten cambios de vestuario al instante sin reentrenar.

---

## Qué he medido

Comparación de una tirada del método directo (Opción A) frente a Mini Pryxon (Opción B) sobre *El andén* con las mismas fichas y motor:

| | Opción A (solo fichas y guion) | Opción B (libro, planta y revisor) |
|---|---|---|
| Avisos del revisor | 11 | 2 |
| Reloj | Marca otra hora en el plano 1 | Misma hora en toda la secuencia |
| Tren detenido | Falta en el plano 2 y gira entre planos | Presente y orientado en el mismo sentido |
| Luz y pavimento | Sol visible y suelo mojado en varios planos | Amanecer frío y pavimento seco |

También se probó sin intervención manual sobre *El andén* y sobre un segundo guion de thriller nocturno ([guion/la-gasolinera.pdf](guion/la-gasolinera.pdf)) con Nano Banana 3 (0 avisos de continuidad en los 5 planos) para verificar que ninguna regla está acoplada al guion de la estación:

![El andén sin intervención manual](entrega/anden-sin-retoques.jpg)

![La gasolinera sin intervención manual con Nano Banana 3](entrega/gasolinera-sin-retoques.jpg)

---

## Limitaciones y qué haría con más tiempo

**Limitaciones actuales**
- **Cero avisos no garantiza cero fallos:** el revisor visual reduce muchísimo la deriva, pero no sustituye el criterio del director (de ahí la aprobación explícita de fichas y la opción de marcar falsos positivos).
- **Fondos en contraplano aproximados:** la planta 2D controla geometría y pide la vista coherente, pero no impone la arquitectura a nivel de píxel en giros de 180°.
- **Una secuencia por proyecto** en esta versión; en cortos largos con decenas de planos la coherencia de entidades que tardan en reaparecer requiere memoria visual persistente por escena.

**Con más tiempo**
1. **Previz 3D ligera (bloqueo volumétrico):** exportar renders de profundidad/silueta desde la planta para imponer perspectiva y fondos exactos en contraplanos.
2. **Edición con máscara espacial (`inpainting`):** pasar directamente las zonas dibujadas en el editor como máscara binaria al motor para garantizar que el resto del fotograma no cambia ni un píxel.
3. **Evaluación cuantitativa multi-tirada:** benchmark con varios guiones y etiquetas humanas para medir precisión/recall del revisor por modelo.
4. **Múltiples secuencias y cambios de vestuario por día narrativo**, más gestión de proyectos compartidos con equipos de producción.

*Desarrollado con apoyo de herramientas de IA para la programación y la revisión de pruebas.*
