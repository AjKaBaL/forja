!define MUI_LANGDLL_WINDOWTITLE "Forja"
!define MUI_LANGDLL_INFO "Language / Idioma / 语言 / Язык / 언어"

!macro customWelcomePage
  !insertmacro MUI_PAGE_WELCOME
!macroend

; O programa abre no idioma escolhido aqui (src/main/language.ts). Dá para trocar em Configurações.
!macro customInstall
  FileOpen $0 "$INSTDIR\language.txt" w
  FileWrite $0 "$LANGUAGE"
  FileClose $0
!macroend

!macro customUnInstall
  Delete "$INSTDIR\language.txt"
!macroend
