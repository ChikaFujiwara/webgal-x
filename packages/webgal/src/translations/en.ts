const en = {
  // 通用
  common: {
    yes: 'OK',
    no: 'Cancel',
  },

  menu: {
    options: {
      title: 'OPTIONS',
      pages: {
        system: {
          title: 'System',
          options: {
            autoSpeed: {
              title: 'Autoplay Speed',
              options: {
                slow: 'Slow',
                medium: 'Medium',
                fast: 'Fast',
              },
            },
            language: {
              title: 'Language',
            },
            resetData: {
              title: 'Clear or Reset Data',
              options: {
                clearGameSave: 'Clear game saving',
                resetSettings: 'Reset settings',
                clearAll: 'Clear all data',
              },
              dialogs: {
                clearGameSave: 'Are you sure you want to clear game saving',
                resetSettings: 'Are you sure you want to reset all settings',
                clearAll: 'Are you sure you want to clear all data',
              },
            },
            gameSave: {
              title: 'Import or Export Game Saving and Options',
              options: {
                export: 'Export game saving and options',
                import: 'Import game saving and options',
              },
              dialogs: {
                import: {
                  title: 'Are you sure you want to import game saving and options',
                  tip: 'Import game saving',
                  error: 'Parse game saving failed',
                },
              },
            },
            about: {
              title: 'About WebGAL',
              subTitle: 'WebGAL: An Open-Source Web-Based Visual Novel Engine',
              version: 'Version',
              source: 'Source Code Repository',
              contributors: 'Contributors',
              website: 'Website',
            },
            skipAll: {
              title: 'Skip Mode',
              options: {
                read: 'Read',
                all: 'All',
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
          title: 'Display',
          options: {
            fullScreen: {
              title: 'Full Screen',
              options: {
                on: 'ON',
                off: 'OFF',
              },
            },
            textSpeed: {
              title: 'Text Speed',
              options: {
                slow: 'Slow',
                medium: 'Medium',
                fast: 'Fast',
              },
            },
            textSize: {
              title: 'Text Size',
              options: {
                small: 'Small',
                medium: 'Medium',
                large: 'Large',
              },
            },
            textFont: {
              title: 'Text Font',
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
              title: 'Preview Text Showing',
              text: "You are previewing the text's font, size and playback speed, now. You can adjust the above options according to your perception.",
            },
          },
        },
        sound: {
          title: 'Sound',
          options: {
            volumeMain: { title: 'Main Volume' },
            vocalVolume: { title: 'Vocal Volume' },
            bgmVolume: { title: 'BGM Volume' },
            seVolume: { title: 'Sound Effects Volume' },
            uiSeVolume: { title: 'UI Sound Effects Volume' },
          },
        },
        // language: {
        //   title: '语言',
        //   options: {
        //   },
        // },
      },
    },
    saving: {
      title: 'SAVE',
      isOverwrite: 'Are you sure you want to overwrite this save?',
    },
    loadSaving: {
      title: 'LOAD',
    },
    flowchart: {
      title: 'FLOWCHART',
    },
    title: {
      title: 'TITLE',
    },
    exit: {
      title: 'BACK',
    },
  },

  title: {
    start: {
      title: 'START',
      subtitle: '',
    },
    continue: {
      title: 'CONTINUE',
      subtitle: '',
    },
    options: {
      title: 'OPTIONS',
      subtitle: '',
    },
    load: {
      title: 'LOAD',
      subtitle: '',
    },
    extra: {
      title: 'EXTRA',
      subtitle: '',
    },
    exit: {
      title: 'EXIT',
      subtitle: '',
      tips: 'Are you sure you want to exit?',
    },
  },

  gaming: {
    noSaving: 'No saving',
    buttons: {
      hide: 'Hide',
      show: 'Show',
      backlog: 'Backlog',
      flowchart: 'Flowchart',
      replay: 'Replay',
      auto: 'Auto',
      forward: 'Forward',
      skipReadScene: 'Skip Read',
      gallery: 'Gallery',
      exitReplay: 'Exit Replay',
      quicklySave: 'Quickly Save',
      quicklyLoad: 'Quickly Load',
      save: 'Save',
      load: 'Load',
      fullscreen: 'Full Screen',
      options: 'Options',
      title: 'Title',
      titleTips: 'Confirm return to the title screen',
    },
    flowchart: {
      title: 'Flowchart',
      empty: 'No flowchart',
      locked: 'Locked',
      main: 'Main',
      character: 'Route',
      root: 'Start',
      chapter: 'Chapter',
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

export default en;
