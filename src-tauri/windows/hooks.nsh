; Uninstalling Fonema also removes its updater (docs/updates.md); an update never runs this.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    nsExec::Exec 'schtasks /Delete /TN "Fonema update" /F'
    RMDir /r "G:\AI\fonema-build"
  ${EndIf}
!macroend
