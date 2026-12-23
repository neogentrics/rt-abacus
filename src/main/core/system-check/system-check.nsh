; Recon Towers system check for Windows installers (recon-core, piece system-check). The app's side, with the same
; number and the same words, is system-check.js beside this file.
;
; Turns a computer away before anything is written: Windows older than 10 version 22H2 (build 19045), 32-bit Windows,
; or a server edition. A silent install shows nothing and ends with exit code 1633.
;
; In the app's build/installer.nsh:
;   !include "${PROJECT_DIR}\src\main\core\system-check\system-check.nsh"
;   !macro preInit
;     !insertmacro reconSystemCheck
;   !macroend
; preInit runs before electron-builder's own 64-bit check, so every refusal reads the same.
;
; For tests (see README.md): RECON_SYSTEM_CHECK=skip, RECON_TEST_WINDOWS_BUILD, RECON_TEST_WINDOWS_TYPE (Client or Server).

!include "LogicLib.nsh"
!include "x64.nsh"

!define /ifndef RECON_MIN_BUILD 19045

!macro reconSystemCheck
  !ifndef BUILD_UNINSTALLER
    Push $0
    Push $1
    Push $2
    ReadEnvStr $0 "RECON_SYSTEM_CHECK"
    ${If} $0 != "skip"
      ReadEnvStr $0 "RECON_TEST_WINDOWS_BUILD"
      ReadEnvStr $1 "RECON_TEST_WINDOWS_TYPE"
      ${If} ${RunningX64}
        SetRegView 64
      ${EndIf}
      ${If} $0 == ""
        ReadRegStr $0 HKLM "SOFTWARE\Microsoft\Windows NT\CurrentVersion" "CurrentBuildNumber"
      ${EndIf}
      ${If} $1 == ""
        ReadRegStr $1 HKLM "SOFTWARE\Microsoft\Windows NT\CurrentVersion" "InstallationType"
      ${EndIf}
      SetRegView lastused
      ; "Server" and "Server Core" are servers; "Client" is not.
      StrCpy $2 $1 6
      ${If} $2 == "Server"
        StrCpy $2 "Windows Server"
      ${ElseIfNot} ${RunningX64}
        StrCpy $2 "32-bit Windows"
      ${Else}
        StrCpy $2 ""
        ${If} $0 != ""
        ${AndIf} $0 < ${RECON_MIN_BUILD}
          StrCpy $2 "Windows build $0"
        ${EndIf}
      ${EndIf}
      ${If} $2 != ""
        MessageBox MB_OK|MB_ICONSTOP "${PRODUCT_NAME} needs Windows 10 version 22H2 (build ${RECON_MIN_BUILD}) or later, 64-bit. Windows Server editions are not supported. This computer has $2." /SD IDOK
        SetErrorLevel 1633
        Quit
      ${EndIf}
    ${EndIf}
    Pop $2
    Pop $1
    Pop $0
  !endif
!macroend
