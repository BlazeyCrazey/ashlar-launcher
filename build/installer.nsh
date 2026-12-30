; Opens our own window (Setup.cs) instead of the standard pages. That window runs this installer again
; with /S, so updates and scripts that already use /S are not affected. If it cannot start, the standard pages appear.
!macro preInit
  !ifndef BUILD_UNINSTALLER
    ${IfNot} ${Silent}
      InitPluginsDir
      File "/oname=$PLUGINSDIR\setup-window.exe" "${PROJECT_DIR}\dist\setup\setup-window.exe"
      ClearErrors
      ExecWait '"$PLUGINSDIR\setup-window.exe" "$EXEPATH" "${INSTALL_REGISTRY_KEY}"' $0
      ${IfNot} ${Errors}
      ${AndIf} $0 == 0
        SetErrorLevel 0
        Quit
      ${EndIf}
    ${EndIf}
  !endif
!macroend
