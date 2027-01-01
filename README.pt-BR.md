# Forja

[English](README.md) · **Português** · [Español](README.es.md) · [中文](README.zh-CN.md) · [Русский](README.ru.md) · [한국어](README.ko.md)

Um estúdio para Windows que cria acabamentos de armas do Counter-Strike 2, da primeira ideia até a Steam Workshop. Pinte a textura, veja na arma de verdade em 3D, teste o desgaste, confira com as regras da Valve e envie pelo editor oficial do CS2.

![O Ateliê, com a textura e a arma em 3D](docs/atelier.png)

## Recursos

### Pintura
- **Camadas, máscaras e seleções** na textura, com pincéis, degradês, formas, texto, filtros e importação de PSD, PNG e TGA.
- **Bancada 3D**: o modelo da arma ao lado da textura. Pinte, selecione peças e troque cores direto nele.
- **Material por peça**: tinta, metal, metal escovado, madeira, carbono e borracha quadriculada, cada um com seu brilho e metal.
- **Arte na arma**: solte uma imagem no modelo e ela acompanha a forma, passando pelas emendas.
- **Simulador de desgaste**: as cinco faixas lado a lado e a conferência de leitura no desgaste máximo.

### IA, se você quiser
- **Criar com IA**: dê um tema e ela faz o conceito, pinta cada peça, aplica o acabamento e abre o projeto já revisado.
- **Refazer só um lugar**: selecione uma área e escreva o que quer ali. Nada fora da seleção muda.
- **Grátis por padrão**: usa o que estiver no seu PC (Ollama, LM Studio, Automatic1111 ou Forge) ou serviços grátis. Nada pago roda sem mostrar o preço e perguntar antes.

### Conferência e publicação
- **Inspeção**: confere a textura com as regras da Valve, cada uma com fonte e data, e leva ao ponto exato de cada problema.
- **Publicação passo a passo**: instala a skin no editor do CS2, tira as fotos no jogo, preenche o formulário e mostra tudo antes de enviar. Nada sai sem a sua confirmação.
- **Referências e tendências**: pesquise na Workshop, compare semelhança e veja quais armas têm espaço para algo novo.

| Inspeção | Criar com IA |
| --- | --- |
| ![Inspeção](docs/inspection.png) | ![Criar com IA](docs/create.png) |

### App
- Inglês, português, espanhol, chinês, russo e coreano, seguindo o Windows ou a sua escolha.
- Escuro por padrão, com modo claro.
- Projetos com pastas, tags, templates, versões e um arquivo `.forja` para levar de um PC para outro.

| Início | Modo claro |
| --- | --- |
| ![Início](docs/home.png) | ![Modo claro](docs/light.png) |

## Instalação

Baixe na versão mais recente:

- `Forja-Setup-<versão>.exe`: instalador. Escolha o idioma e a pasta.
- `Forja-Portable-<versão>.exe`: roda sem instalar.

Os arquivos não têm assinatura digital, então o Windows pode mostrar o aviso de "aplicativo desconhecido".

Você também precisa de:

1. **Counter-Strike 2**, instalado pela Steam.
2. **CS2 Workshop Tools**, grátis: Steam > Counter-Strike 2 > Propriedades > DLC.
3. O **leitor de modelos**. Abra *Ambiente* na Forja e clique em *Instalar leitor de modelos*.

A página *Ambiente* mostra o que está pronto e o que falta.

## De onde vêm os modelos das armas

Nenhum arquivo da Valve vem com a Forja nem está neste repositório. O app lê os modelos, as texturas e os ajustes de acabamento do CS2 instalado no seu próprio PC, sem mudar o jogo, usando o [Source2Viewer](https://github.com/ValveResourceFormat/ValveResourceFormat). Quando o jogo atualiza, ele lê de novo.

## Como funciona

1. A lista de estilos e os limites de cada um vêm dos templates do Workshop Tools do seu PC, então batem com a versão que você tem.
2. O modelo e o mapa UV da arma são extraídos uma vez por versão do jogo e ficam guardados.
3. O que você pinta fica em camadas. Exportar gera os `.tga` no formato que o editor espera.
4. A Inspeção usa o [`rules/cs2-workshop.json`](rules/cs2-workshop.json). Cada regra tem a fonte oficial e a data em que foi conferida.
5. Para publicar, a Forja trabalha no editor da própria Valve. Você entra na Steam pela janela da Steam, e o app nunca vê a sua senha.

Os projetos ficam no seu PC, em `%APPDATA%\Forja`. As chaves de IA e da Steam são cifradas pelo Windows. Desinstalar não apaga os seus projetos.

## Limites

- A prévia 3D é próxima, não exata: o shader do jogo não é público. Confira o resultado no Workshop Item Editor.
- Seguir as regras não quer dizer que a skin será aceita. Quem decide é a Valve.
- Tirar as fotos e preencher o formulário usam a janela do CS2, então não mexa no mouse nem no teclado enquanto isso.
- O acordo legal da Steam tem de ser lido e aceito por você.
- As imagens de IA dependem do modelo. Desenhar no próprio PC pede uma placa de vídeo dedicada.
- Só Windows 10 e 11, x64, com placa de vídeo que aceite WebGL 2.

## Compilar

Precisa do Node.js 24 ou parecido.

```powershell
npm install
npm run dev
npm run typecheck
npm test
npm run e2e
npm run dist
```

O `npm run e2e` abre o app de verdade fora da tela, com uma pasta de dados própria e IA, Steam e GitHub simulados, então não mexe nos seus projetos nem precisa de internet. As partes que usam o CS2 são puladas quando ele não está instalado. Os instaladores saem em `dist/`.

| Pasta | O que tem |
| --- | --- |
| `src/main` | Janelas, banco de projetos, serviços de IA, Steam e tudo o que as telas podem pedir |
| `src/main/env`, `src/main/models` | Encontrar o CS2 e ler os modelos das armas |
| `src/main/cs2` | O editor do CS2: instalar a skin, fotos e o formulário da Workshop |
| `src/main/parsers` | Formatos da Valve: VDF, KV3, `.vmat` e `.vcompmat` |
| `src/renderer/src/atelier` | O Ateliê: motor de pintura, bancada 3D, acabamento e desgaste, publicação |
| `src/renderer/src/pages` | As outras páginas |
| `src/shared` | Lógica sem tela: camadas, cor, UV, materiais, inspeção, pedidos à IA |
| `src/shared/i18n` | Todos os textos, em seis idiomas |
| `rules` | As regras da Valve, com fonte e data |
| `tests`, `e2e` | Testes automáticos |

## Adaptar

- **Outro idioma**: o texto em português do código é a chave. Copie `src/shared/i18n/en.json`, traduza os valores e acrescente o idioma em `src/shared/i18n/index.ts` e em `installerLanguages`. O `npm run e2e:languages` abre todas as páginas e lista o que ficou sem tradução.
- **Outro serviço de IA**: a lista está em `src/shared/aiPresets.ts`. O que for compatível com a API da OpenAI funciona pelo endereço.
- **Regras novas da Valve**: edite `rules/cs2-workshop.json` e aumente o `version`. Também dá para importar em *Configurações*, sem compilar de novo.
- **Suas próprias versões**: troque o `updatesRepo` em `src/main/settings.ts`. O botão de atualizar só instala o arquivo cujo SHA-256 bate com o do GitHub.
- Mantenha os **arquivos da Valve fora do repositório**: leia do CS2 da própria pessoa.
- Mantenha a **conferência da seleção**: todo retoque compara os pixels de fora e é cancelado se algum mudou.
- Mantenha a **confirmação antes de enviar**, e nunca aceite o acordo da Steam por alguém.
- Mantenha o **aviso de preço** antes de qualquer IA paga.

## Licença

[MIT](LICENSE) © AjKaBaL

A licença vale para o código. As skins das imagens são de AjKaBaL. Counter-Strike e Steam são marcas da Valve Corporation, e este projeto não tem afiliação com a Valve.

## Créditos

Um projeto pessoal de [AjKaBaL](https://github.com/AjKaBaL).

Usa [Source2Viewer](https://github.com/ValveResourceFormat/ValveResourceFormat), [three.js](https://threejs.org), [React](https://react.dev) e [Electron](https://www.electronjs.org).
