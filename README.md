# Mini Pryxon

Convierte el guion de "El andén" en un storyboard de 5 planos en el que Elena, su abrigo, la maleta, la carta, el reloj, el tren y la luz son los mismos de un plano a otro.

![Arriba, solo fichas y texto del guion. Abajo, con libro de continuidad, planta y revisor](entrega/comparacion.jpg)

*Arriba, el método directo: fichas y texto del guion. Abajo, este proyecto. Mismas fichas y mismo motor.*

Resultado: [storyboard en PDF](entrega/storyboard.pdf) · [vídeo de la herramienta](entrega/demo.mp4)

## Arrancar

Hace falta Node 22 o superior.

```bash
npm install
npm run demo          # abre el resultado ya generado, sin clave
```

Para generar:

```bash
cp .env.example .env  # pon OPENAI_API_KEY
npm start             # http://localhost:3000 y sube guion/el-anden.pdf
```

Pasos en la interfaz: subir el PDF, revisar y aprobar las fichas, generar el storyboard. También hay consola (`npm run cli`) y pruebas (`npm test`, `npm run check`).

## Cómo resuelvo la coherencia

Pasar una imagen de referencia resuelve bien la cara y la ropa. No resuelve lo que cambia durante la escena ni dónde está cada cosa. Por eso hay cuatro piezas:

1. **Fichas.** Una imagen por personaje y objeto, y el lugar vacío. Los detalles que el guion revela tarde se aplican desde el principio: los guantes solo se citan en el plano 4, pero están en la ficha de Elena. El director las aprueba antes de gastar en planos.
2. **Libro de continuidad** (`src/continuity.ts`). El modelo de lenguaje no redacta los prompts: extrae *cambios* ("plano 4: la carta entra en el bolsillo"). El código los arrastra plano a plano y sabe qué es verdad en cada uno. Se puede leer y corregir en la interfaz.
3. **Planta** (`src/staging.ts`). Personajes, tren y cámaras tienen coordenadas. Con geometría sencilla se calcula hacia qué lado mira cada uno, si la cámara salta el eje y qué se ve al fondo aunque el guion no lo cite.
4. **Revisor** (`src/review.ts`). Del mismo libro salen el prompt y unas preguntas concretas ("¿la maleta está en el suelo?"). Otro modelo mira la imagen y las contesta. Si algo falla, se corrige hasta dos veces, siempre desde la mejor toma. Encadenar ediciones acumula deriva.

El plano más abierto se genera primero y sirve de referencia de luz y lugar a los demás, salvo al cenital: ahí empujaba la cámara a un ángulo bajo.

### Cambiar algo sin romper el resto

Cada toma guarda una huella de lo que usó. Si cambias la chaqueta de Elena, se marcan los planos 1, 2, 4 y 5. Al actualizar, se edita cada toma en vez de rehacerla, y el plano de Tomás no se toca. Costó unos 0,33 $.

![Los cinco planos tras cambiar el abrigo por una chaqueta verde](entrega/cambio-de-chaqueta.jpg)

También se puede dar una nota a un solo plano ("que mire a la izquierda") o mover la cámara en la planta.

## Cómo está montado

```
PDF ─ ingest ─> guion estructurado ─ continuity + staging ─> qué es verdad en cada plano
                                                               ├─ prompts ─> motor de imagen ─> toma
                                                               └─ preguntas ─> revisor ─> corregir o aceptar
```

| Archivo | Qué hace |
|---|---|
| `src/ingest.ts` | Lee el PDF y devuelve al modelo las contradicciones que detecta el código (máximo 3 intentos) |
| `src/pipeline.ts` | Orden de trabajo: fichas, planos, corrección, actualización |
| `src/models/` | Un adaptador por proveedor, con la misma interfaz |
| `src/server.ts`, `web/` | API local y página, sin framework |

**Decisiones**

- **Cambiar de modelo** es elegirlo en el desplegable o en `.env`. Un motor nuevo es una línea en `src/models/index.ts`, o un archivo de unas 25 líneas si el proveedor es nuevo.
- **GPT 2.5 Sunburst** por defecto: es el motor que indica la portada del guion.
- **Carpeta con JSON e imágenes** en vez de base de datos: es un proyecto, un usuario y se puede inspeccionar a mano.
- **Sin entrenar un modelo por personaje (LoRA):** para cinco planos, las fichas ya mantienen la identidad y se cambian en segundos.

## Qué he medido

Una ejecución de cada método, contando avisos del revisor en las tomas elegidas:

| | Solo fichas y guion | Con libro, planta y revisor |
|---|---|---|
| Avisos | 11 | 2 |
| Reloj | Marca otra hora en el plano 1 | Misma hora siempre |
| Tren parado | Falta en el plano 2 y gira entre planos | Presente y en el mismo sentido |
| Luz y suelo | Sol y suelo mojado en varios planos | Alba fría y suelo seco |

No es una comparación estricta. Es una sola muestra, las preguntas salen de mi propio libro y la segunda columna incluye correcciones, automáticas y mías. El método directo ya sostiene muy bien caras y ropa; la mejora está en estado, espacio y luz.

El proyecto de ejemplo suma 1,21 $ con las dos versiones y todas las tomas. El coste de cada plano se ve en su detalle.

**Lo que tuve que corregir a mano en el ejemplo:** la descripción del lugar (suelo seco) y la hora del reloj; la orientación del tren en la planta y el orden de sus vagones; la posición de las cámaras 2 y 3; y dos notas de dirección (tren del plano 1, mirada de Tomás).

## Limitaciones

- **El revisor se equivoca.** Dio por bueno un tren con la locomotora en medio hasta que el libro dijo cómo iba ordenado. Y a veces protesta por matices: los dos avisos que quedan en el plano 3 son de encuadre. Avisa, pero decide una persona.
- **Generador y revisor son del mismo proveedor**, así que pueden compartir puntos ciegos.
- **La planta que propone el modelo puede estar mal.** Hay comprobaciones (nadie dentro del tren, todo lo citado cae en cuadro), pero conviene mirarla.
- **El fondo es aproximado.** Los planos 2 y 3 comparten la vista del lugar. Al pedir el andén girado 90°, el modelo devolvía la misma imagen en espejo.
- **Los motores de Gemini están escritos pero no probados:** solo tenía clave de OpenAI.
- Una secuencia y un lugar por guion. No genera vídeo.

## Con más tiempo

1. Medir en serio: varios guiones, varias tiradas y etiquetas humanas para saber cuánto acierta el revisor.
2. Un lugar en 3D muy simple para sacar fondos fieles a cada cámara.
3. Fijar zonas de la imagen al corregir, para garantizar que el resto no cambia ni un píxel.
4. Pasar uno o dos planos a vídeo, usando el estado del plano siguiente como final.
5. Varias secuencias, con vestuario por día de la historia.

Hecho con ayuda de IA (Claude Code) para el código y la documentación.
