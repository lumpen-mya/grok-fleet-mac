; The Windows installer: for this person only (no administrator), one click, in Korean. Filled in by pack-win.mjs with /D values.
Unicode true
ManifestDPIAware true
ManifestSupportedOS all
RequestExecutionLevel user
SetCompressor /SOLID lzma
!include LogicLib.nsh
!include FileFunc.nsh
!include WinVer.nsh
!include x64.nsh
!define APP "Grok Fleet"
!define EXE "Grok Fleet.exe"
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP}"
Name "${APP}"
OutFile "${OUT}"
Icon "${ICON}"
UninstallIcon "${ICON}"
SetFont "Malgun Gothic" 9
BrandingText "${APP} ${VERSION}"
InstallDir "$LOCALAPPDATA\Programs\${APP}"
LoadLanguageFile "${NSISDIR}\Contrib\Language files\Korean.nlf"
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=${LANG_KOREAN} "ProductName" "${APP}"
VIAddVersionKey /LANG=${LANG_KOREAN} "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=${LANG_KOREAN} "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=${LANG_KOREAN} "FileDescription" "${APP} 설치"
VIAddVersionKey /LANG=${LANG_KOREAN} "LegalCopyright" "lumpen"
Page instfiles
UninstPage uninstConfirm
UninstPage instfiles
AutoCloseWindow true
ShowInstDetails nevershow
ShowUninstDetails nevershow
Var Open

; Is the app still open? Windows does not let its program file be written then.
!macro WaitForApp UN
Function ${UN}WaitForApp
  StrCpy $1 0
  again:
  IfFileExists "$INSTDIR\${EXE}" 0 free
  ClearErrors
  FileOpen $0 "$INSTDIR\${EXE}" a
  IfErrors busy
  FileClose $0
  Goto free
  busy:
  IntOp $1 $1 + 1
  ${If} $1 < 60
    Sleep 500
    ${If} $1 > 4
    ${AndIfNot} ${Silent}
      MessageBox MB_OKCANCEL|MB_ICONINFORMATION "Grok Fleet가 열려 있어요. 앱을 닫고 ‘확인’을 눌러 주세요." IDOK again
      Abort
    ${EndIf}
    Goto again
  ${EndIf}
  RMDir /r "$INSTDIR\new"
  SetErrorLevel 3
  Abort
  free:
FunctionEnd
!macroend
!insertmacro WaitForApp ""
!insertmacro WaitForApp "un."

Function .onInit
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${APP}" ; always here: the uninstaller clears this folder
  ${IfNot} ${AtLeastWin10}
  ${OrIfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "Grok Fleet는 64비트 Windows 10 이상에서 쓸 수 있어요." /SD IDOK
    Abort
  ${EndIf}
  ; One at a time: an earlier one may still be waiting for the app to be closed. It is let go of when this program ends.
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "GrokFleetSetup") p.r0'
  System::Call 'kernel32::WaitForSingleObject(p r0, i 90000)'
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/RUN" $1
  StrCpy $Open 0
  ${IfNot} ${Errors}
  ${OrIfNot} ${Silent}
    StrCpy $Open 1
  ${EndIf}
FunctionEnd

; Puts what was unpacked beside the app in its place, file by file: each takes the old one's place at once. On the stack: the folder, "" for all of it.
Function PutIn
  Exch $R0
  Push $R1
  Push $R2
  CreateDirectory "$INSTDIR$R0"
  FindFirst $R1 $R2 "$INSTDIR\new$R0\*"
  next:
  StrCmp $R2 "" done
  StrCmp $R2 "." more
  StrCmp $R2 ".." more
  ${If} ${FileExists} "$INSTDIR\new$R0\$R2\*.*"
    Push "$R0\$R2"
    Call PutIn
  ${Else}
    StrCpy $1 0
    try:
    System::Call 'kernel32::MoveFileExW(w "$INSTDIR\new$R0\$R2", w "$INSTDIR$R0\$R2", i 1) i.r0'
    ${If} $0 == 0
      IntOp $1 $1 + 1
      ${If} $1 < 50 ; a virus scanner may be reading it
        Sleep 200
        Goto try
      ${EndIf}
      MessageBox MB_OK|MB_ICONSTOP "파일을 바꾸지 못했어요. 컴퓨터를 다시 시작한 뒤 설치해 주세요." /SD IDOK
      SetErrorLevel 4
      Abort
    ${EndIf}
  ${EndIf}
  more:
  FindNext $R1 $R2
  Goto next
  done:
  FindClose $R1
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

Section
  Call WaitForApp
  ; Unpacking takes a while. The old app stays whole meanwhile, for one who opens it again right after closing it.
  RMDir /r "$INSTDIR\new"
  SetOverwrite on
  SetOutPath "$INSTDIR\new"
  File /r "${FROM}/*.*"
  SetOutPath "$INSTDIR"
  Call WaitForApp
  ; Claude Code or Codex may be using the small helper right now. A program in use cannot be written over, but it can be moved aside.
  Delete "$INSTDIR\resources\old-*.exe"
  ${If} ${FileExists} "$INSTDIR\resources\grok-fleet-mcp.exe"
    System::Call "kernel32::GetTickCount()i.r2"
    Rename "$INSTDIR\resources\grok-fleet-mcp.exe" "$INSTDIR\resources\old-$2.exe"
    Delete "$INSTDIR\resources\old-*.exe"
  ${EndIf}
  ReadRegStr $3 HKCU "${UNKEY}" "DisplayVersion"
  Push ""
  Call PutIn
  RMDir /r "$INSTDIR\new"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\${APP}.lnk" "$INSTDIR\${EXE}"
  ${If} $3 == "" ; only the first time: one that was taken off the desktop stays off
    CreateShortcut "$DESKTOP\${APP}.lnk" "$INSTDIR\${EXE}"
  ${EndIf}
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "${APP}"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "lumpen"
  WriteRegStr HKCU "${UNKEY}" "URLInfoAbout" "https://fleet.lumpen.fyi/"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" ${KB}
SectionEnd
Function .onInstSuccess
  ${If} $Open == 1
    Exec '"$INSTDIR\${EXE}"'
  ${EndIf}
FunctionEnd

Function un.onInit
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${APP}"
FunctionEnd
Section "Uninstall"
  Call un.WaitForApp
  RMDir /r "$INSTDIR"
  Delete "$SMPROGRAMS\${APP}.lnk"
  Delete "$DESKTOP\${APP}.lnk"
  DeleteRegKey HKCU "${UNKEY}"
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "앱에 저장한 Grok 키와 로그인도 지울까요?$\r$\n받은 답과 파일은 그대로 남아요." /SD IDNO IDNO keep
  RMDir /r "$APPDATA\${APP}"
  keep:
SectionEnd
