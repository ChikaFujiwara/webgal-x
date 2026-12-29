const de = {
  // 通用
  common: {
    yes: 'Ja',
    no: 'Nein',
  },

  menu: {
    options: {
      title: 'OPTIONEN',
      pages: {
        system: {
          title: 'System',
          options: {
            autoSpeed: {
              title: 'Auto-Geschwindigkeit',
              options: {
                slow: 'Langsam',
                medium: 'Normal',
                fast: 'Schnell',
              },
            },
            language: {
              title: 'Sprache',
            },
            resetData: {
              title: 'Daten löschen oder zurücksetzen',
              options: {
                clearGameSave: 'Alle Spielstände löschen',
                resetSettings: 'Alle Einstellungen zurücksetzen',
                clearAll: 'Alle Daten löschen',
              },
              dialogs: {
                clearGameSave: 'Sind Sie sicher, dass Sie den Spielstand löschen möchten?',
                resetSettings: 'Sind Sie sicher, dass Sie alle Einstellungen zurücksetzen möchten?',
                clearAll: 'Sind Sie sicher, dass Sie alle Daten löschen möchten?',
              },
            },
            gameSave: {
              title: 'Spielstand und Optionen importieren oder exportieren',
              options: {
                export: 'Spielstand und Optionen exportieren',
                import: 'Spielstand und Optionen importieren',
              },
              dialogs: {
                import: {
                  title: 'Sind Sie sicher, dass Sie den Spielstand und die Optionen importieren möchten?',
                  tip: 'Spielstand importieren',
                  error: 'Ein Fehler ist beim Analysieren des Spielstands aufgetreten',
                },
              },
            },
            about: {
              title: 'Über WebGAL',
              subTitle: 'WebGAL: Eine Open-Source Web-Based Visual Novel Engine',
              version: 'Version',
              source: 'Source Code Repository',
              contributors: 'Contributors',
              website: 'Website',
            },
            skipAll: {
              title: 'Schnellvorlauf-Modus',
              options: {
                read: 'Gelesen',
                all: 'Alle',
              },
            },
            cloudSync: {
              upload: 'Upload to Cloud',
              download: 'Download from Cloud',
              settings: 'Cloud Sync Settings',
              importConfirm: 'Overwrite local saves with cloud backup?',
              gameKey: 'Game Key',
              profile: 'Profile ID',
              token: 'Sync Token',
              endpoint: 'Server URL',
              saveAndRefresh: 'Save & Refresh',
              viewAll: 'View All Cloud Saves',
              resetDefault: 'Reset Default',
            },
          },
        },
        display: {
          title: 'Darstellung',
          options: {
            textSpeed: {
              title: 'Geschwindigkeit der Textanzeige',
              options: {
                slow: 'Langsam',
                medium: 'Normal',
                fast: 'Schnell',
              },
            },
            textSize: {
              title: 'Textgröße',
              options: {
                small: 'Klein',
                medium: 'Normal',
                large: 'Groß',
              },
            },
            textFont: {
              title: 'Schriftart',
              options: {
                resourceHanRounded: 'Resource Han Rounded',
                siYuanSimSun: 'Source Han Serif',
                SimHei: 'Sans',
              },
            },
            textboxOpacity: {
              title: 'Textbox Opacity',
            },
            textPreview: {
              title: 'Vorschautext wird angezeigt',
              text: 'Sie können jederzeit die Schriftart, Größe und Wiedergabegeschwindigkeit des Textes nach Ihrer Vorliebe anpassen.',
            },
          },
        },
        sound: {
          title: 'Ton',
          options: {
            volumeMain: { title: 'Hauptlautstärke' },
            vocalVolume: { title: 'Stimmlautstärke' },
            bgmVolume: { title: 'Musiklautstärke' },
            seVolume: { title: 'Soundeffektlautstärke' },
            uiSeVolume: { title: 'UI Soundeffektlautstärke' },
          },
        },
        // language: {
        //   title: 'Sprache',
        //   options: {
        //   },
        // },
      },
    },
    saving: {
      title: 'SPEICHERN',
      isOverwrite: 'Sind Sie sicher, dass Sie diesen Spielstand überschreiben möchten?',
    },
    loadSaving: {
      title: 'LADEN',
    },
    flowchart: {
      title: 'ABLAUF',
    },
    title: {
      title: 'TITEL',
    },
    exit: {
      title: 'ZURÜCK',
    },
  },

  title: {
    start: {
      title: 'STARTEN',
      subtitle: '',
    },
    continue: {
      title: 'WEITERLESEN',
      subtitle: '',
    },
    options: {
      title: 'OPTIONEN',
      subtitle: '',
    },
    load: {
      title: 'LADEN',
      subtitle: '',
    },
    extra: {
      title: 'EXTRA',
      subtitle: '',
    },
    exit: {
      title: 'BEENDEN',
      subtitle: '',
      tips: 'Sind Sie sicher, dass Sie das Spiel beenden möchten?',
    },
  },

  gaming: {
    noSaving: 'Keine Speicherung',
    buttons: {
      hide: 'Verstecken',
      show: 'Anzeigen',
      backlog: 'Verlauf',
      flowchart: 'Ablauf',
      replay: 'Wiedergabe',
      auto: 'Auto',
      forward: 'Überspringen',
      skipReadScene: 'Skip Read',
      gallery: 'Gallery',
      exitReplay: 'Exit Replay',
      quicklySave: 'Quickly Save',
      quicklyLoad: 'Quickly Load',
      save: 'Speichern',
      load: 'Laden',
      fullscrreen: 'Vollbild',
      options: 'Optionen',
      title: 'Titel',
    },
    flowchart: {
      title: 'Ablauf',
      empty: 'Kein Ablauf',
      locked: 'Gesperrt',
      main: 'Haupt',
      character: 'Route',
      root: 'Start',
      chapter: 'Kapitel',
    },
    skipToast: {
      alreadyUnread: 'Already at unread dialogue',
      choice: 'Reached choice',
      link: 'Reached link',
      sceneEnd: 'Skipped read segment',
      blocked: 'Reached unskippable scene',
      unread: 'Reached unread dialogue',
      prefix: 'Skipped',
      unit: 'lines',
    },
  },

  extra: {
    title: 'EXTRA',
    gallery: {
      cgTab: 'CG Gallery',
      bgmTab: 'Music Room',
      sceneTab: 'Scene Replay',
      previewToggleTip: 'Locked by save progress by default; click to preview all temporarily',
      previewAll: 'Preview All',
      byProgress: 'By Progress',
      close: 'Back (Esc)',
      allEventCg: 'All Event CGs',
      allTracks: 'All Tracks',
      allScenes: 'All Scenes',
      locked: 'Locked',
      playScene: 'Replay Scene',
      selectTrack: 'Select an unlocked track',
      searchBgm: 'Search track title / number…',
    },
  },

  tips: {
    title: 'TIPS',
    collapse: 'Hide',
  },
};

export default de;
