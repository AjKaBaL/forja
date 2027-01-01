# Forja

[English](README.md) · [Português](README.pt-BR.md) · [Español](README.es.md) · [中文](README.zh-CN.md) · [Русский](README.ru.md) · **한국어**

첫 아이디어부터 Steam 창작마당까지, Counter-Strike 2 무기 도색을 만드는 Windows 프로그램입니다. 텍스처를 그리고, 실제 무기의 3D 모델에서 확인하고, 마모를 시험하고, Valve 규칙과 비교한 뒤 CS2 공식 편집기로 제출합니다.

![텍스처와 3D 무기가 보이는 아틀리에](docs/atelier.png)

## 기능

### 그리기
- **레이어, 마스크, 선택 영역**: 브러시, 그라데이션, 도형, 텍스트, 필터를 텍스처에 쓰고 PSD, PNG, TGA를 가져옵니다.
- **3D 작업대**: 텍스처 옆에 무기 모델이 있습니다. 모델 위에서 바로 그리고, 부품을 고르고, 색을 바꿉니다.
- **부품별 재질**: 페인트, 금속, 브러시드 메탈, 나무, 카본, 격자무늬 고무. 저마다 광택과 금속 맵이 따로 있습니다.
- **무기 위에 그림 놓기**: 이미지를 모델에 놓으면 모양을 따라가고 이음새도 넘어갑니다.
- **마모 시뮬레이터**: 다섯 마모 단계를 나란히 보고, 최대 마모에서도 그림이 잘 보이는지 확인합니다.

### AI (원할 때만)
- **AI로 만들기**: 주제를 주면 콘셉트를 만들고, 부품마다 칠하고, 도색을 적용해 검토까지 끝난 프로젝트를 엽니다.
- **한 곳만 다시 만들기**: 영역을 선택하고 원하는 내용을 적으세요. 선택 영역 밖은 바뀌지 않습니다.
- **기본은 무료**: PC에 있는 서비스(Ollama, LM Studio, Automatic1111, Forge)나 무료 서비스를 씁니다. 유료 서비스는 가격을 보여 주고 먼저 물어봅니다.

### 확인과 게시
- **검사**: 출처와 날짜가 있는 Valve 규칙으로 텍스처를 확인하고, 문제가 있는 정확한 위치로 안내합니다.
- **단계별 게시**: CS2 편집기에 스킨을 설치하고, 게임 안에서 사진을 찍고, 양식을 채운 뒤, 보내기 전에 모두 보여 줍니다. 확인 없이는 아무것도 보내지 않습니다.
- **레퍼런스와 트렌드**: 창작마당을 검색하고, 유사도를 비교하고, 새로운 디자인이 들어갈 만한 무기를 찾습니다.

| 검사 | AI로 만들기 |
| --- | --- |
| ![검사](docs/inspection.png) | ![AI로 만들기](docs/create.png) |

### 앱
- 영어, 포르투갈어, 스페인어, 중국어, 러시아어, 한국어. Windows 언어를 따르거나 직접 고릅니다.
- 기본은 어두운 화면이고 밝은 모드도 있습니다.
- 폴더, 태그, 템플릿, 버전을 갖춘 프로젝트와, PC 사이에서 옮길 수 있는 `.forja` 파일.

| 홈 | 밝은 모드 |
| --- | --- |
| ![홈](docs/home.png) | ![밝은 모드](docs/light.png) |

## 설치

최신 릴리스에서 내려받으세요.

- `Forja-Setup-<버전>.exe`: 설치 프로그램. 언어와 폴더를 고를 수 있습니다.
- `Forja-Portable-<버전>.exe`: 설치 없이 실행됩니다.

파일에 디지털 서명이 없어서 Windows가 "알 수 없는 앱" 경고를 표시할 수 있습니다.

다음도 필요합니다.

1. Steam으로 설치한 **Counter-Strike 2**.
2. 무료인 **CS2 Workshop Tools**: Steam > Counter-Strike 2 > 속성 > DLC.
3. **모델 리더**. Forja에서 *환경*을 열고 *모델 리더 설치*를 누르세요.

*환경* 페이지에서 준비된 것과 빠진 것을 볼 수 있습니다.

## 무기 모델의 출처

Forja와 이 저장소에는 Valve 파일이 없습니다. 앱은 [Source2Viewer](https://github.com/ValveResourceFormat/ValveResourceFormat)를 사용해 내 PC에 설치된 CS2에서 모델, 텍스처, 도색 설정을 읽으며 게임은 바꾸지 않습니다. 게임이 업데이트되면 다시 읽습니다.

## 작동 방식

1. 도색 스타일 목록과 한도는 내 PC의 Workshop Tools 템플릿에서 읽으므로 설치된 버전과 일치합니다.
2. 무기 모델과 UV 맵은 게임 버전마다 한 번만 추출해 캐시에 저장합니다.
3. 그린 내용은 레이어에 남습니다. 내보내면 편집기가 요구하는 형식의 `.tga` 파일이 만들어집니다.
4. 검사는 [`rules/cs2-workshop.json`](rules/cs2-workshop.json)을 사용합니다. 모든 규칙에 공식 출처와 확인한 날짜가 있습니다.
5. 게시할 때 Forja는 Valve의 편집기에서 작업합니다. 로그인은 Steam 창에서 하며 앱은 비밀번호를 볼 수 없습니다.

프로젝트는 내 PC의 `%APPDATA%\Forja`에 저장됩니다. AI와 Steam 키는 Windows가 암호화합니다. 프로그램을 제거해도 프로젝트는 지워지지 않습니다.

## 한계

- 3D 미리 보기는 비슷하지만 똑같지는 않습니다. 게임의 셰이더가 공개되지 않았기 때문입니다. 결과는 Workshop Item Editor에서 확인하세요.
- 규칙을 지켜도 스킨이 채택된다는 뜻은 아닙니다. 결정은 Valve가 합니다.
- 사진 촬영과 양식 작성은 CS2 창을 사용하므로 그동안 마우스와 키보드를 건드리지 마세요.
- Steam 법적 계약은 본인이 직접 읽고 동의해야 합니다.
- AI 이미지는 모델에 따라 다릅니다. 내 PC에서 생성하려면 외장 그래픽 카드가 필요합니다.
- WebGL 2를 지원하는 그래픽 카드가 있는 Windows 10, 11 x64 전용입니다.

## 빌드

Node.js 24 또는 비슷한 버전이 필요합니다.

```powershell
npm install
npm run dev
npm run typecheck
npm test
npm run e2e
npm run dist
```

`npm run e2e`는 실제 앱을 화면 밖에서 열고, 별도의 데이터 폴더와 모의 AI, Steam, GitHub 서비스를 사용합니다. 그래서 프로젝트를 건드리지 않고 인터넷도 필요 없습니다. CS2가 없으면 관련된 부분은 건너뜁니다. 설치 파일은 `dist/`에 만들어집니다.

| 경로 | 내용 |
| --- | --- |
| `src/main` | 창, 프로젝트 데이터베이스, AI 서비스, Steam, 페이지가 요청할 수 있는 모든 것 |
| `src/main/env`, `src/main/models` | CS2 찾기와 무기 모델 읽기 |
| `src/main/cs2` | CS2 편집기: 스킨 설치, 사진, 창작마당 양식 |
| `src/main/parsers` | Valve 파일 형식: VDF, KV3, `.vmat`, `.vcompmat` |
| `src/renderer/src/atelier` | 아틀리에: 그리기 엔진, 3D 작업대, 도색과 마모, 게시 |
| `src/renderer/src/pages` | 나머지 페이지 |
| `src/shared` | 화면이 없는 로직: 레이어, 색, UV, 재질, 검사, AI 프롬프트 |
| `src/shared/i18n` | 여섯 언어로 된 모든 글 |
| `rules` | 출처와 날짜가 있는 Valve 규칙 |
| `tests`, `e2e` | 자동 테스트 |

## 고쳐 쓰기

- **다른 언어**: 코드의 포르투갈어 글이 키입니다. `src/shared/i18n/en.json`을 복사해 값을 번역하고, `src/shared/i18n/index.ts`와 `installerLanguages`에 언어를 추가하세요. `npm run e2e:languages`는 모든 페이지를 열어 번역되지 않은 부분을 알려 줍니다.
- **다른 AI 서비스**: 목록은 `src/shared/aiPresets.ts`에 있습니다. OpenAI API와 호환되면 주소만 넣어도 작동합니다.
- **Valve의 새 규칙**: `rules/cs2-workshop.json`을 고치고 `version`을 올리세요. 다시 빌드하지 않고 *설정*에서 가져올 수도 있습니다.
- **직접 만드는 릴리스**: `src/main/settings.ts`의 `updatesRepo`를 바꾸세요. 업데이트 버튼은 GitHub가 알려 주는 SHA-256과 일치하는 파일만 설치합니다.
- **Valve 파일은 저장소에 넣지 마세요**: 사용하는 사람의 CS2에서 읽어야 합니다.
- **선택 영역 확인**을 유지하세요. 수정할 때마다 바깥 픽셀을 비교하고 하나라도 바뀌면 취소합니다.
- **보내기 전 확인**을 유지하고, 다른 사람 대신 Steam 계약에 동의하지 마세요.
- 유료 AI를 쓰기 전의 **가격 안내**를 유지하세요.

## 라이선스

[MIT](LICENSE) © AjKaBaL

라이선스는 코드에 적용됩니다. 이미지 속 스킨은 AjKaBaL이 만들었습니다. Counter-Strike와 Steam은 Valve Corporation의 상표이며, 이 프로젝트는 Valve와 관련이 없습니다.

## 크레딧

[AjKaBaL](https://github.com/AjKaBaL)의 개인 프로젝트입니다.

[Source2Viewer](https://github.com/ValveResourceFormat/ValveResourceFormat), [three.js](https://threejs.org), [React](https://react.dev), [Electron](https://www.electronjs.org)을 사용합니다.
