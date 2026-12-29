const zhTw = {
  // 通用
  common: {
    yes: '是',
    no: '否',
  },

  menu: {
    options: {
      title: '設定',
      pages: {
        system: {
          title: '系統',
          options: {
            autoSpeed: {
              title: '自動播放速度',
              options: {
                slow: '慢',
                medium: '中',
                fast: '快',
              },
            },
            language: {
              title: '語言',
            },
            resetData: {
              title: '清除或還原紀錄',
              options: {
                clearGameSave: '清除所有存檔',
                resetSettings: '還原預設設定',
                clearAll: '清除所有紀錄',
              },
              dialogs: {
                clearGameSave: '確定要清除存檔嗎',
                resetSettings: '確定要還原預設設定嗎',
                clearAll: '確定要清除所有紀錄嗎',
              },
            },
            gameSave: {
              title: '匯入或匯出存檔與設定',
              options: {
                export: '匯出存檔與設定',
                import: '匯入存檔與設定',
              },
              dialogs: {
                import: {
                  title: '確定要匯入存檔與設定嗎',
                  tip: '匯入存檔',
                  error: '存檔匯入失敗',
                },
              },
            },
            about: {
              title: '關於 WebGAL',
              subTitle: 'WebGAL：開源的線上視覺小說製作引擎',
              version: '版本號',
              source: '原始碼倉庫',
              contributors: '貢獻者',
              website: '網站',
            },
            skipAll: {
              title: '快進模式',
              options: {
                read: '已讀',
                all: '全部',
              },
            },
            cloudSync: {
              upload: '上傳至雲端',
              download: '從雲端下載',
              settings: '雲同步設定',
              importConfirm: '確定要將雲端存檔覆蓋匯入到本地嗎？',
              gameKey: '遊戲標識 Key',
              profile: '存檔分組 ID',
              token: '同步口令',
              endpoint: '服務地址',
              saveAndRefresh: '儲存並刷新狀態',
              viewAll: '查看雲端全部遊戲存檔',
              resetDefault: '恢復預設設定',
            },
          },
        },
        display: {
          title: '顯示',
          options: {
            fullScreen: {
              title: '全螢幕模式',
              options: {
                on: '開啟',
                off: '關閉',
              },
            },
            textSpeed: {
              title: '文字顯示速度',
              options: {
                slow: '慢',
                medium: '中',
                fast: '快',
              },
            },
            textSize: {
              title: '文字大小',
              options: {
                small: '小',
                medium: '中',
                large: '大',
              },
            },
            textFont: {
              title: '文字字體',
              options: {
                resourceHanRounded: '資源圓體',
                siYuanSimSun: '思源宋體',
                SimHei: '黑體',
              },
            },
            textboxOpacity: {
              title: '文字方塊不透明度',
            },
            textPreview: {
              title: '文字顯示預覽',
              text: '現在預覽的是文字方塊字體大小和播放速度的情況，您可以根據您的觀感調整上面的設定。',
            },
          },
        },
        sound: {
          title: '音量',
          options: {
            volumeMain: { title: '主音量' },
            vocalVolume: { title: '語音音量' },
            bgmVolume: { title: '背景音樂音量' },
            seVolume: { title: '音效音量' },
            uiSeVolume: { title: '介面音效音量' },
            voiceOption: { title: '是否中斷語音' },
            voiceStop: { title: '停止語音' },
            voiceContinue: { title: '繼續語音' },
          },
        },
        // language: {
        //   title: '語言',
        //   options: {
        //   },
        // },
      },
    },
    saving: {
      title: '存檔',
      isOverwrite: '是否要覆蓋存檔?',
    },
    loadSaving: {
      title: '讀檔',
    },
    flowchart: {
      title: '流程圖',
    },
    title: {
      title: '主選單',
      options: {
        load: '',
        extra: 'CG模式',
      },
    },
    exit: {
      title: '返回',
    },
  },

  title: {
    start: {
      title: '開始遊戲',
      subtitle: 'START',
    },
    continue: {
      title: '繼續遊戲',
      subtitle: 'CONTINUE',
    },
    options: {
      title: '遊戲設定',
      subtitle: 'OPTIONS',
    },
    load: {
      title: '讀取存檔',
      subtitle: 'LOAD',
    },
    extra: {
      title: 'CG模式',
      subtitle: 'EXTRA',
    },
    exit: {
      title: '退出遊戲',
      subtitle: 'EXIT',
      tips: '確定要退出遊戲嗎？',
    },
  },

  gaming: {
    noSaving: '暫無存檔',
    buttons: {
      hide: '隱藏',
      show: '顯示',
      backlog: '回想',
      flowchart: '流程圖',
      replay: '重播',
      auto: '自動',
      forward: '加速',
      skipReadScene: '跳已讀',
      gallery: '鑑賞',
      exitReplay: '退出回想',
      quicklySave: '快速存檔',
      quicklyLoad: '快速讀檔',
      save: '存檔',
      load: '讀檔',
      fullscreen: '全螢幕',
      options: '設定',
      title: '主選單',
      titleTips: '確定要返回主選單嗎？',
    },
    flowchart: {
      title: '流程圖',
      empty: '暫無流程圖',
      locked: '未解鎖',
      main: '主線',
      character: '個人線',
      root: '開始',
      chapter: '章節',
    },
    skipToast: {
      alreadyUnread: '當前已是未讀劇情',
      choice: '已到達選擇枝',
      link: '已到達超連結',
      sceneEnd: '已跳過本段已讀劇情',
      blocked: '已到達不可跳過演出',
      unread: '已到達未讀劇情',
      prefix: '已跳過',
      unit: '句',
    },
  },

  extra: {
    title: '鑑賞模式',
    gallery: {
      cgTab: 'CG 鑑賞',
      bgmTab: 'BGM 鑑賞',
      sceneTab: '場景回想',
      previewToggleTip: '預設依存檔與遊玩進度鎖定未見內容；點擊可臨時預覽全部內容',
      previewAll: '全開預覽中',
      byProgress: '依存檔進度',
      close: '返回 (Esc)',
      allEventCg: '全部事件 CG',
      allTracks: '全部曲目',
      allScenes: '全部回想場景',
      locked: '未解鎖',
      playScene: '點擊回放',
      selectTrack: '選擇已解鎖曲目開始播放',
      searchBgm: '搜尋已解鎖曲名 / 編號…',
    },
  },

  tips: {
    title: 'TIPS 譯註',
    collapse: '收起',
  },
};

export default zhTw;
