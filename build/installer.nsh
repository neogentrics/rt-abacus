; Extra installer steps (electron-builder includes this file into the NSIS installer).
;
; An unsupported Windows is turned away before anything is written (the shared system check, recon-core).
!include "${PROJECT_DIR}\src\main\core\system-check\system-check.nsh"
!macro preInit
  !insertmacro reconSystemCheck
!macroend

!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Install RT Abacus"
  !define MUI_WELCOMEPAGE_TEXT "RT Abacus keeps your money records in one file on your own computer, locked with your passphrase.$\r$\n$\r$\nThe installer never asks for administrator rights. Your books are never inside the program folder and are not touched when you update or uninstall."
  !insertmacro MUI_PAGE_WELCOME
!macroend
