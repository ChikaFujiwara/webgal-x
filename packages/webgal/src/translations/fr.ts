const fr = {
  // 通用
  common: {
    yes: 'OK',
    no: 'Annuler',
  },

  menu: {
    options: {
      title: 'OPTIONS',
      pages: {
        system: {
          title: 'Système',
          options: {
            autoSpeed: {
              title: 'Vitesse de lecture automatique',
              options: {
                slow: 'Lente',
                medium: 'Moyenne',
                fast: 'Rapide',
              },
            },
            language: {
              title: 'Langue',
            },
            resetData: {
              title: 'Effacer ou réinitialiser les données',
              options: {
                clearGameSave: 'Effacer la sauvegarde du jeu',
                resetSettings: 'Réinitialiser les paramètres',
                clearAll: 'Tout effacer',
              },
              dialogs: {
                clearGameSave: 'Êtes-vous sûr de vouloir effacer la sauvegarde du jeu',
                resetSettings: 'Êtes-vous sûr de vouloir réinitialiser tous les paramètres',
                clearAll: 'Êtes-vous sûr de vouloir tout effacer',
              },
            },
            gameSave: {
              title: 'Importer ou exporter la sauvegarde du jeu et les options',
              options: {
                export: 'Exporter la sauvegarde du jeu et les options',
                import: 'Importer la sauvegarde du jeu et les options',
              },
              dialogs: {
                import: {
                  title: 'Êtes-vous sûr de vouloir importer la sauvegarde du jeu et les options',
                  tip: 'Importer la sauvegarde du jeu',
                  error: "Impossible d'analyser la sauvegarde du jeu",
                },
              },
            },
            about: {
              title: 'À propos de WebGAL',
              subTitle: 'WebGAL: Un moteur de visual novel basé sur le web en open-source',
              version: 'Version',
              source: 'Dépôt de code source',
              contributors: 'Contributeurs',
              website: 'Site web',
            },
            skipAll: {
              title: 'Mode Avance Rapide',
              options: {
                read: 'Lu',
                all: 'Tout',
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
          title: 'Affichage',
          options: {
            textSpeed: {
              title: "Vitesse d'affichage du texte",
              options: {
                slow: 'Lente',
                medium: 'Moyenne',
                fast: 'Rapide',
              },
            },
            textSize: {
              title: 'Taille du texte',
              options: {
                small: 'Petite',
                medium: 'Moyenne',
                large: 'Grande',
              },
            },
            textFont: {
              title: 'Police du texte',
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
              title: "Aperçu de l'affichage du texte",
              text: 'Vous prévisualisez la police, la taille et la vitesse de lecture du texte, maintenant. Vous pouvez ajuster les options ci-dessus selon votre perception.',
            },
          },
        },
        sound: {
          title: 'Son',
          options: {
            volumeMain: { title: 'Volume principal' },
            vocalVolume: { title: 'Volume des voix' },
            bgmVolume: { title: 'Volume de la musique de fond' },
            seVolume: { title: 'Volume des effets sonores' },
            uiSeVolume: { title: 'Volume de l’interface utilisateur' },
          },
        },
        // language: {
        //   title: 'Langue',
        //   options: {
        //   },
        // },
      },
    },
    saving: {
      title: 'SAUVEGARDER',
      isOverwrite: 'Êtes-vous sûr de vouloir écraser cette sauvegarde ?',
    },
    loadSaving: {
      title: 'CHARGER',
    },
    flowchart: {
      title: 'PARCOURS',
    },
    title: {
      title: 'TITRE',
    },
    exit: {
      title: 'RETOUR',
    },
  },

  title: {
    start: {
      title: 'COMMENCER',
      subtitle: '',
    },
    continue: {
      title: 'CONTINUER',
      subtitle: '',
    },
    options: {
      title: 'OPTIONS',
      subtitle: '',
    },
    load: {
      title: 'CHARGER',
      subtitle: '',
    },
    extra: {
      title: 'EXTRA',
      subtitle: '',
    },
    exit: {
      title: 'QUITTER',
      subtitle: '',
      tips: 'Êtes-vous sûr de vouloir quitter ?',
    },
  },

  gaming: {
    noSaving: 'Aucune sauvegarde',
    buttons: {
      hide: 'Masquer',
      show: 'Afficher',
      backlog: 'Journal',
      flowchart: 'Parcours',
      replay: 'Rejouer',
      auto: 'Automatique',
      forward: 'Avancer',
      skipReadScene: 'Skip Read',
      gallery: 'Gallery',
      exitReplay: 'Exit Replay',
      quicklySave: 'Sauvegarde rapide',
      quicklyLoad: 'Chargement rapide',
      save: 'Sauvegarder',
      load: 'Charger',
      fullscrren: 'Plein écran',
      options: 'Options',
      title: 'Titre',
      titleTips: "Confirmer le retour à l'écran titre ?",
    },
    flowchart: {
      title: 'Parcours',
      empty: 'Aucun parcours',
      locked: 'Verrouillé',
      main: 'Principal',
      character: 'Route',
      root: 'Début',
      chapter: 'Chapitre',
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

export default fr;
