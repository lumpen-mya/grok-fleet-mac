<p align="center"><img src="images/icon.png" width="96" alt=""></p>
<h1 align="center">Grok Fleet</h1>
<p align="center">여러 그록 클라우드를 한곳에서 관리하는 Mac·Windows 앱이에요.<br><a href="https://fleet.lumpen.fyi"><b>fleet.lumpen.fyi에서 다운로드</b></a></p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="images/list-dark.webp">
  <img src="images/list.webp" alt="Grok Fleet 화면. 그록 기기 세 대가 각자 다른 일을 하고 있어요.">
</picture>

## 이런 걸 할 수 있어요

- Mac, 리눅스, Windows 기기가 지금 뭘 하는지 한 화면에서 볼 수 있어요.
- 원하는 기기에서 Grok, Claude, Codex, Gemini에게 일을 시키거나 명령을 실행해요.
- 그록 대화와 터미널을 앱 안에서 여섯 대까지 나란히 볼 수 있어요.
- 노트북을 덮거나 앱을 꺼도 일은 계속되고, 다시 켜면 답을 받아 와요.
- 작은 창으로 줄여 항상 위에 띄워 두고, 하는 일과 답을 보면서 바로 시킬 수 있어요. Mac에서는 창 없이 메뉴 막대 아이콘만 두고 쓸 수도 있어요.
- MCP를 지원하는 에이전트라면 쓰던 대화창에서 그대로 시킬 수 있어요. Claude Code와 Codex는 앱 설정에서 버튼만 누르면 연결돼요.

## 필요한 것

- Apple Silicon Mac(macOS 14 이상)이나 64비트(x64) Windows 10·11 PC
- 그록 프리미엄 이상 요금제와 Grok Build 키. 앱은 무료고 오픈소스예요.

Windows에서 처음 열 때 ‘Windows의 PC 보호’ 창이 뜰 수 있어요. 아직 게시자 인증을 받지 않은 앱이라서예요. [fleet.lumpen.fyi](https://fleet.lumpen.fyi)에서 받은 파일이 맞다면 ‘추가 정보’를 누르고 ‘실행’을 눌러 주세요.

처음 켜면 구독부터 키 만들기, 기기 켜기까지 앱이 순서대로 알려 드려요.

## 이런 기기를 쓸 수 있어요

| Mac | 리눅스 | Windows |
|---|---|---|
| ![Mac 바탕화면](images/os-mac.webp) | ![리눅스 바탕화면](images/os-linux.webp) | ![Windows 바탕화면](images/os-windows.webp) |
| macOS 26, Apple Silicon | Ubuntu 24.04 | Windows Server 2022 |
| 6코어, 메모리 10GB, 디스크 105GB | 4코어, 메모리 16GB, 디스크 254GB | 4코어, 메모리 16GB, 디스크 256GB |

최대 8대까지 동시에 일을 시킬 수 있어요. 맥 3대, 리눅스 3대, 윈도우 2대면 **38개 코어, 메모리 110GB, 디스크 1.6TB**예요. 화면과 사양은 2026년 12월에 직접 찍고 재 본 거라 달라질 수 있어요.

## 더 알아보기

- [Mac 없이 아이폰 앱 만들기](https://fleet.lumpen.fyi/guide/iphone-app-without-mac)
- [Claude Code와 Codex에서 그록 기기 쓰기(MCP)](https://fleet.lumpen.fyi/guide/claude-code-codex-mcp)
- [그록 클라우드 기기 사양과 요금](https://fleet.lumpen.fyi/guide/grok-cloud-machines)

## 문의

버그를 발견했거나 바라는 점이 있다면 [Issues](https://github.com/lumpen-mya/grok-fleet-mac/issues)에 남겨 주세요. 키나 토큰은 적지 마세요.

마음에 드셨다면 위의 ⭐ Star를 눌러 주세요!

## 코드로 직접 실행하기

앱만 쓰실 거라면 [fleet.lumpen.fyi](https://fleet.lumpen.fyi)에서 받는 게 가장 쉬워요. 코드로 실행하려면 Node.js 22 이상이 필요해요.

```sh
npm ci
npm start
```

- 크롬에서 로그인 가져오기와 Claude Code·Codex 연결까지 쓰려면 `node scripts/native.mjs`를 한 번 실행해 주세요. Mac에서는 Xcode 명령줄 도구가, Windows에서는 Go가 필요해요. 크롬에서 가져오기는 서명된 앱에서만 돼요.
- 테스트는 `npm test`로 돌려요. 처음이라면 먼저 `node node_modules/electron/install.js`로 Electron을 받아 두세요. 진짜 그록에는 연결하지 않고, 테스트용 가짜 서버만 써요.
- Mac 설치 파일은 `npm run pack`으로 만들어요. 본인의 Apple Developer ID가 필요해요. Windows 설치 파일은 Mac에서 `npm run pack-win`으로 만들고, Go와 makensis가 필요해요.

| 폴더 | 내용 |
|---|---|
| `src/` | 앱(Electron). 화면은 `src/ui/`에 있어요 |
| `engine/` | 그록 기기에 일을 보내고 답을 받아 오는 부분 |
| `native/` | 크롬 로그인 가져오기(Swift), Claude Code·Codex 연결(Swift, Go) |
| `scripts/`, `test/` | 설치 파일 만들기, 테스트 |

고치고 싶은 게 있다면 먼저 [Issues](https://github.com/lumpen-mya/grok-fleet-mac/issues)에 적어 주세요. 바로 Pull Request를 보내셔도 돼요. 보내 주신 코드에도 같은 GPL-3.0이 적용돼요.

## 라이선스

Copyright (C) 2026 lumpen-mya

코드는 [GNU GPL 3.0](LICENSE)으로 공개해요. 누구나 쓰고 고칠 수 있지만, 고친 버전을 배포할 때는 그 코드도 같은 조건으로 공개해야 해요. 보증은 없어요.

Grok Fleet라는 이름과 앱 아이콘은 이 라이선스에 들어 있지 않아요. 고친 버전을 배포할 때는 다른 이름과 아이콘을 써 주세요. 화면 사진에 나오는 macOS, Ubuntu, Windows, Grok 등의 디자인과 상표는 각 회사의 것이에요.

## English

Grok Fleet is a Mac and Windows app for managing several Grok cloud machines in one place: see what each one is doing, give each its own work, and open their screens side by side. It needs an Apple Silicon Mac with macOS 14 or later or a 64-bit (x64) Windows 10 or 11 PC, a Grok Premium plan or higher, and a Grok Build key. The Windows installer is not code-signed yet, so Windows may warn you the first time you open it. The app is in Korean. Download it at [fleet.lumpen.fyi](https://fleet.lumpen.fyi). To run it from source, use Node.js 22 or later: `npm ci`, then `npm start`.

The code is licensed under the [GNU GPL 3.0](LICENSE) only, without any warranty. The name Grok Fleet and the app icon are not covered by that license: please use a different name and icon for a modified version you distribute.

---

Grok Fleet는 개인이 만든 앱이에요. SpaceXSI, Anthropic, OpenAI, Google과는 관계가 없고, 제품 이름과 상표는 각 회사의 것이에요.
