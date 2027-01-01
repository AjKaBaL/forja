# Forja

[English](README.md) · [Português](README.pt-BR.md) · **Español** · [中文](README.zh-CN.md) · [Русский](README.ru.md) · [한국어](README.ko.md)

Un estudio para Windows que crea acabados de armas de Counter-Strike 2, desde la primera idea hasta Steam Workshop. Pinta la textura, mírala en el arma real en 3D, prueba el desgaste, compárala con las reglas de Valve y envíala con el editor oficial de CS2.

![El Taller, con la textura y el arma en 3D](docs/atelier.png)

## Funciones

### Pintura
- **Capas, máscaras y selecciones** en la textura, con pinceles, degradados, formas, texto, filtros e importación de PSD, PNG y TGA.
- **Banco 3D**: el modelo del arma junto a la textura. Pinta, elige piezas y cambia colores directamente en él.
- **Material por pieza**: pintura, metal, metal cepillado, madera, carbono y goma cuadriculada, cada uno con su propio brillo y metal.
- **Arte sobre el arma**: suelta una imagen en el modelo y sigue la forma, también en las costuras.
- **Simulador de desgaste**: los cinco niveles lado a lado y una comprobación de legibilidad con el desgaste máximo.

### IA, si la quieres
- **Crear con IA**: dale un tema y hace el concepto, pinta cada pieza, aplica el acabado y abre el proyecto ya revisado.
- **Rehacer un solo lugar**: selecciona una zona y escribe lo que quieres ahí. Fuera de la selección no cambia nada.
- **Gratis por defecto**: usa lo que haya en tu PC (Ollama, LM Studio, Automatic1111 o Forge) o servicios gratuitos. Nada de pago se usa sin mostrar el precio y preguntar antes.

### Revisión y publicación
- **Inspección**: compara la textura con las reglas de Valve, cada una con su fuente y fecha, y te lleva al punto exacto de cada problema.
- **Publicación paso a paso**: instala la skin en el editor de CS2, hace las fotos en el juego, rellena el formulario y lo muestra todo antes de enviar. Nada sale sin tu confirmación.
- **Referencias y tendencias**: busca en Workshop, compara parecidos y mira qué armas tienen sitio para algo nuevo.

| Inspección | Crear con IA |
| --- | --- |
| ![Inspección](docs/inspection.png) | ![Crear con IA](docs/create.png) |

### Aplicación
- Inglés, portugués, español, chino, ruso y coreano, según Windows o lo que elijas.
- Oscura por defecto, con modo claro.
- Proyectos con carpetas, etiquetas, plantillas, versiones y un archivo `.forja` para llevarlos de un PC a otro.

| Inicio | Modo claro |
| --- | --- |
| ![Inicio](docs/home.png) | ![Modo claro](docs/light.png) |

## Instalación

Descarga de la última versión:

- `Forja-Setup-<versión>.exe`: instalador. Elige el idioma y la carpeta.
- `Forja-Portable-<versión>.exe`: funciona sin instalar.

Los archivos no tienen firma digital, así que Windows puede mostrar un aviso de "aplicación desconocida".

También necesitas:

1. **Counter-Strike 2**, instalado con Steam.
2. **CS2 Workshop Tools**, gratis: Steam > Counter-Strike 2 > Propiedades > DLC.
3. El **lector de modelos**. Abre *Entorno* en Forja y pulsa *Instalar lector de modelos*.

La página *Entorno* muestra qué está listo y qué falta.

## De dónde salen los modelos de las armas

Forja no incluye ningún archivo de Valve, y este repositorio tampoco. La aplicación lee los modelos, las texturas y los ajustes de acabado del CS2 instalado en tu propio PC, sin cambiar el juego, con [Source2Viewer](https://github.com/ValveResourceFormat/ValveResourceFormat). Los vuelve a leer cuando el juego se actualiza.

## Cómo funciona

1. La lista de estilos y sus límites salen de las plantillas de Workshop Tools de tu PC, así que coinciden con la versión que tienes.
2. El modelo y el mapa UV del arma se extraen una vez por versión del juego y se guardan.
3. Lo que pintas queda en capas. Al exportar se generan los `.tga` en el formato que espera el editor.
4. La Inspección usa [`rules/cs2-workshop.json`](rules/cs2-workshop.json). Cada regla tiene su fuente oficial y la fecha en que se comprobó.
5. Para publicar, Forja trabaja en el editor de la propia Valve. Inicias sesión en la ventana de Steam y la aplicación nunca ve tu contraseña.

Los proyectos se quedan en tu PC, en `%APPDATA%\Forja`. Windows cifra las claves de IA y de Steam. Desinstalar no borra tus proyectos.

## Límites

- La vista previa 3D es cercana, no exacta: el shader del juego no es público. Comprueba el resultado en Workshop Item Editor.
- Cumplir las reglas no significa que una skin será aceptada. Decide Valve.
- Hacer las fotos y rellenar el formulario usan la ventana de CS2, así que no toques el ratón ni el teclado mientras tanto.
- El acuerdo legal de Steam lo tienes que leer y aceptar tú.
- Las imágenes de IA dependen del modelo. Dibujar en tu propio PC necesita una tarjeta gráfica dedicada.
- Solo Windows 10 y 11, x64, con una tarjeta gráfica compatible con WebGL 2.

## Compilar

Necesita Node.js 24 o similar.

```powershell
npm install
npm run dev
npm run typecheck
npm test
npm run e2e
npm run dist
```

`npm run e2e` abre la aplicación real fuera de la pantalla, con su propia carpeta de datos y con IA, Steam y GitHub simulados, así que no toca tus proyectos ni necesita internet. Las partes que usan CS2 se omiten si no está instalado. Los instaladores quedan en `dist/`.

| Carpeta | Qué contiene |
| --- | --- |
| `src/main` | Ventanas, base de datos de proyectos, servicios de IA, Steam y todo lo que las páginas pueden pedir |
| `src/main/env`, `src/main/models` | Encontrar CS2 y leer los modelos de las armas |
| `src/main/cs2` | El editor de CS2: instalar la skin, fotos y el formulario de Workshop |
| `src/main/parsers` | Formatos de Valve: VDF, KV3, `.vmat` y `.vcompmat` |
| `src/renderer/src/atelier` | El Taller: motor de pintura, banco 3D, acabado y desgaste, publicación |
| `src/renderer/src/pages` | Las demás páginas |
| `src/shared` | Lógica sin pantalla: capas, color, UV, materiales, inspección, peticiones a la IA |
| `src/shared/i18n` | Todos los textos, en seis idiomas |
| `rules` | Las reglas de Valve, con fuente y fecha |
| `tests`, `e2e` | Pruebas automáticas |

## Adaptarlo

- **Otro idioma**: el texto en portugués del código es la clave. Copia `src/shared/i18n/en.json`, traduce los valores y añade el idioma en `src/shared/i18n/index.ts` y en `installerLanguages`. `npm run e2e:languages` abre todas las páginas y lista lo que quedó sin traducir.
- **Otro servicio de IA**: la lista está en `src/shared/aiPresets.ts`. Lo que sea compatible con la API de OpenAI funciona por su dirección.
- **Reglas nuevas de Valve**: edita `rules/cs2-workshop.json` y sube `version`. También se puede importar en *Configuración*, sin compilar de nuevo.
- **Tus propias versiones**: cambia `updatesRepo` en `src/main/settings.ts`. El botón de actualizar solo instala un archivo cuyo SHA-256 coincide con el que indica GitHub.
- Mantén los **archivos de Valve fuera del repositorio**: léelos del CS2 de cada persona.
- Mantén la **comprobación de la selección**: cada retoque compara los píxeles de fuera y se cancela si alguno cambió.
- Mantén la **confirmación antes de enviar**, y nunca aceptes el acuerdo de Steam por otra persona.
- Mantén el **aviso de precio** antes de usar una IA de pago.

## Licencia

[MIT](LICENSE) © AjKaBaL

La licencia cubre el código. Las skins de las imágenes son de AjKaBaL. Counter-Strike y Steam son marcas de Valve Corporation, y este proyecto no está afiliado a Valve.

## Créditos

Un proyecto personal de [AjKaBaL](https://github.com/AjKaBaL).

Usa [Source2Viewer](https://github.com/ValveResourceFormat/ValveResourceFormat), [three.js](https://threejs.org), [React](https://react.dev) y [Electron](https://www.electronjs.org).
