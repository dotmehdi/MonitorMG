; Installation et désinstallation de MonitorMG.
; - Mise à jour lancée par MonitorMG sans garder les données (/FRESH) : profils, réglages
;   et journal (%APPDATA%\MonitorMG) sont effacés une fois les fichiers installés. L'ancienne
;   version est fermée à ce stade, la nouvelle n'a pas encore démarré.
; - Désinstallation (hors mise à jour) : retire le lancement avec Windows, sinon Windows
;   tenterait de lancer un fichier disparu, et l'économiseur d'écran de MonitorMG
;   (MonitorMG.scr, lien vers l'exécutable posé à côté de lui), désélectionné s'il était choisi.
; - Si l'utilisateur coche « Supprimer les données de l'application », retire aussi les
;   profils et le journal, que le modèle Tauri ignore, et désélectionne un économiseur
;   ajouté à la bibliothèque (rangé dans ces données).
; ${PRODUCTNAME} vaut « MonitorMG » ; une version d'essai a son propre nom, et donc ses
; propres données et son propre lancement avec Windows (voir docs/DEVELOPPEMENT.md).

!macro NSIS_HOOK_POSTINSTALL
  Push $0
  ${GetOptions} $CMDLINE "/FRESH" $0
  ${IfNot} ${Errors}
    SetShellVarContext current
    RmDir /r "$APPDATA\${PRODUCTNAME}"
  ${EndIf}
  Pop $0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "${PRODUCTNAME}"
    Push $0
    ReadRegStr $0 HKCU "Control Panel\Desktop" "SCRNSAVE.EXE"
    ${If} $0 == "$INSTDIR\${MAINBINARYNAME}.scr"
      DeleteRegValue HKCU "Control Panel\Desktop" "SCRNSAVE.EXE"
    ${EndIf}
    Pop $0
    Delete "$INSTDIR\${MAINBINARYNAME}.scr"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    SetShellVarContext current
    ; Économiseur choisi dans la bibliothèque (ou MonitorMG.scr de secours) : il va disparaître.
    Push $0
    Push $1
    Push $2
    ReadRegStr $0 HKCU "Control Panel\Desktop" "SCRNSAVE.EXE"
    StrLen $2 "$APPDATA\${PRODUCTNAME}\"
    StrCpy $1 $0 $2
    ${If} $1 == "$APPDATA\${PRODUCTNAME}\"
      DeleteRegValue HKCU "Control Panel\Desktop" "SCRNSAVE.EXE"
    ${EndIf}
    Pop $2
    Pop $1
    Pop $0
    RmDir /r "$APPDATA\${PRODUCTNAME}"
  ${EndIf}
!macroend
