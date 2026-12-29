const zhCn = {
  // 通用
  common: {
    yes: '是',
    no: '否',
  },

  menu: {
    options: {
      title: '选项',
      pages: {
        system: {
          title: '系统',
          options: {
            autoSpeed: {
              title: '自动播放速度',
              options: {
                slow: '慢',
                medium: '中',
                fast: '快',
              },
            },
            language: {
              title: '语言',
            },
            resetData: {
              title: '清除或还原数据',
              options: {
                clearGameSave: '清除所有存档',
                resetSettings: '还原默认设置',
                clearAll: '清除所有数据',
              },
              dialogs: {
                clearGameSave: '确定要清除存档吗',
                resetSettings: '确定要还原默认设置吗',
                clearAll: '确定要清除所有数据吗',
              },
            },
            gameSave: {
              title: '导入或导出存档与选项',
              options: {
                export: '导出存档与选项',
                import: '导入存档与选项',
              },
              dialogs: {
                import: {
                  title: '确定要导入存档与选项吗',
                  tip: '导入存档',
                  error: '存档解析失败',
                },
              },
            },
            about: {
              title: '关于 WebGAL',
              subTitle: 'WebGAL：开源的网页端视觉小说引擎',
              version: '版本号',
              source: '源代码仓库',
              contributors: '贡献者',
              website: '网站',
            },
            skipAll: {
              title: '快进模式',
              options: {
                read: '已读',
                all: '全部',
              },
            },
            cloudSync: {
              upload: '上传至云端',
              download: '从云端下载',
              settings: '云同步设置',
              importConfirm: '确定要将云端存档覆盖导入到本地吗？',
              gameKey: '游戏标识 Key',
              profile: '存档分组 ID',
              token: '同步口令',
              endpoint: '服务地址',
              saveAndRefresh: '保存并刷新状态',
              viewAll: '查看云端全部游戏存档',
              resetDefault: '恢复默认配置',
            },
          },
        },
        display: {
          title: '显示',
          options: {
            fullScreen: {
              title: '全屏模式',
              options: {
                on: '开启',
                off: '关闭',
              },
            },
            textSpeed: {
              title: '文字显示速度',
              options: {
                slow: '慢',
                medium: '中',
                fast: '快',
              },
            },
            textSize: {
              title: '文本大小',
              options: {
                small: '小',
                medium: '中',
                large: '大',
              },
            },
            textFont: {
              title: '文本字体',
              options: {
                resourceHanRounded: '资源圆体',
                siYuanSimSun: '思源宋体',
                SimHei: '黑体',
              },
            },
            textboxOpacity: {
              title: '文本框不透明度',
            },
            textPreview: {
              title: '文本显示预览',
              text: '现在预览的是文本框字体大小和播放速度的情况，您可以根据您的观感调整上面的选项。',
            },
          },
        },
        sound: {
          title: '音频',
          options: {
            volumeMain: { title: '主音量' },
            vocalVolume: { title: '语音音量' },
            bgmVolume: { title: '背景音乐音量' },
            seVolume: { title: '音效音量' },
            uiSeVolume: { title: '用户界面音效音量' },
            voiceOption: { title: '是否中断语音' },
            voiceStop: { title: '停止语音' },
            voiceContinue: { title: '继续语音' },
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
      title: '存档',
      isOverwrite: '是否覆盖存档？',
    },
    loadSaving: {
      title: '读档',
    },
    flowchart: {
      title: '流程图',
    },
    title: {
      title: '标题',
      options: {
        load: '',
        extra: '鉴赏模式',
      },
    },
    exit: {
      title: '返回',
    },
  },

  title: {
    start: {
      title: '开始游戏',
      subtitle: 'START',
    },
    continue: {
      title: '继续游戏',
      subtitle: 'CONTINUE',
    },
    options: {
      title: '游戏选项',
      subtitle: 'OPTIONS',
    },
    load: {
      title: '读取存档',
      subtitle: 'LOAD',
    },
    extra: {
      title: '鉴赏模式',
      subtitle: 'EXTRA',
    },
    exit: {
      title: '退出游戏',
      subtitle: 'EXIT',
      tips: '确定要退出游戏吗？',
    },
  },

  gaming: {
    noSaving: '暂无存档',
    buttons: {
      hide: '隐藏',
      show: '显示',
      backlog: '回想',
      flowchart: '流程图',
      replay: '重播',
      auto: '自动',
      forward: '快进',
      skipReadScene: '跳已读',
      gallery: '鉴赏',
      exitReplay: '退出回想',
      quicklySave: '快速存档',
      quicklyLoad: '快速读档',
      save: '存档',
      load: '读档',
      fullscreen: '全屏',
      options: '选项',
      title: '标题',
      titleTips: '确定要返回标题界面吗？',
    },
    flowchart: {
      title: '流程图',
      empty: '暂无流程图',
      locked: '未解锁',
      main: '主线',
      character: '个人线',
      root: '开始',
      chapter: '章节',
    },
    skipToast: {
      alreadyUnread: '当前已是未读剧情',
      choice: '已到达选择枝',
      link: '已到达超链接',
      sceneEnd: '已跳过本段已读剧情',
      blocked: '已到达不可跳过演出',
      unread: '已到达未读剧情',
      prefix: '已跳过',
      unit: '句',
    },
  },

  extra: {
    title: '鉴赏模式',
    gallery: {
      cgTab: 'CG 鉴赏',
      bgmTab: 'BGM 鉴赏',
      sceneTab: '场景回想',
      previewToggleTip: '默认按存档与游玩进度锁定未见内容；点击可临时预览全部内容',
      previewAll: '全开预览中',
      byProgress: '按存档进度',
      close: '返回 (Esc)',
      allEventCg: '全部事件 CG',
      allTracks: '全部曲目',
      allScenes: '全部回想场景',
      locked: '未解锁',
      playScene: '点击回放',
      selectTrack: '选择已解锁曲目开始播放',
      searchBgm: '搜索已解锁曲名 / 编号…',
    },
  },

  tips: {
    title: 'TIPS 译注',
    collapse: '收起',
  },
};

export default zhCn;
