import React, { useCallback, useEffect, useState } from 'react';
import {
  applyGameImportData,
  detectAutoGameInfo,
  downloadCloudSaves,
  fetchCloudMeta,
  formatCloudMetaLine,
  formatCloudTime,
  ICloudSaveMeta,
  listCloudGames,
  loadEffectiveCloudCfg,
  resetEffectiveCloudCfg,
  saveEffectiveCloudCfg,
  uploadCloudSaves,
} from '@/Core/controller/storage/cloudSync';
import { showGlogalDialog } from '@/UI/GlobalDialog/GlobalDialog';
import useSoundEffect from '@/hooks/useSoundEffect';
import useTrans from '@/hooks/useTrans';
import buttonStyles from '@/UI/Menu/Options/normalButton.module.scss';
import styles from './cloudSync.module.scss';

export function CloudSyncPanel() {
  const t = useTrans('menu.options.pages.system.options.cloudSync.');
  const tCommon = useTrans('common.');
  const { playSeClick, playSeDialogOpen, playSeEnter } = useSoundEffect();

  const [gameInfo] = useState(() => detectAutoGameInfo());
  const [cfgOpen, setCfgOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [statusKind, setStatusKind] = useState<'normal' | 'ok' | 'err'>('normal');
  const [statusText, setStatusText] = useState('');

  const initCfg = loadEffectiveCloudCfg(gameInfo.gameKey);
  const [inputGameKey, setInputGameKey] = useState(initCfg.gameKey);
  const [inputProfile, setInputProfile] = useState(initCfg.profile);
  const [inputToken, setInputToken] = useState(initCfg.token);
  const [inputEndpoint, setInputEndpoint] = useState(initCfg.endpoint);

  const [gamesListOpen, setGamesListOpen] = useState(false);
  const [gamesLoading, setGamesLoading] = useState(false);
  const [gamesError, setGamesError] = useState('');
  const [gamesList, setGamesList] = useState<ICloudSaveMeta[]>([]);

  const refreshMeta = useCallback(async () => {
    const cfg = loadEffectiveCloudCfg(gameInfo.gameKey);
    setStatusKind('normal');
    setStatusText(`正在查询云端 [${cfg.gameKey} / ${cfg.profile}] 存档状态...`);
    try {
      const { meta } = await fetchCloudMeta(cfg);
      setStatusKind('normal');
      setStatusText(formatCloudMetaLine(meta, cfg.gameKey, cfg.profile));
    } catch (err: any) {
      setStatusKind('err');
      setStatusText(`云端连接失败：${err?.message || err}（可在「云同步设置」中检查地址与口令）`);
    }
  }, [gameInfo.gameKey]);

  useEffect(() => {
    refreshMeta();
  }, [refreshMeta]);

  const handleUpload = async () => {
    if (busy) return;
    playSeClick();
    setBusy(true);
    setStatusKind('normal');
    setStatusText('正在打包并压缩本地存档与进度...');
    try {
      const cfg = loadEffectiveCloudCfg(gameInfo.gameKey);
      const { meta, compressedKb } = await uploadCloudSaves(cfg, gameInfo.gameName);
      setStatusKind('ok');
      setStatusText(`✅ 上传成功（${compressedKb} KB）！${formatCloudMetaLine(meta, cfg.gameKey, cfg.profile)}`);
    } catch (err: any) {
      setStatusKind('err');
      setStatusText(`❌ 上传失败：${err?.message || err}`);
    } finally {
      setBusy(false);
    }
  };

  const handleDownload = async () => {
    if (busy) return;
    playSeClick();
    setBusy(true);
    setStatusKind('normal');
    setStatusText('正在从云端拉取存档数据...');
    try {
      const cfg = loadEffectiveCloudCfg(gameInfo.gameKey);
      const { saveData, summary, meta } = await downloadCloudSaves(cfg, gameInfo.gameName);
      const mismatchMsg =
        summary.sourceGameKey && summary.sourceGameKey !== gameInfo.gameKey
          ? `注意：该云端存档来自游戏「${summary.gameName || summary.sourceGameKey} (${summary.sourceGameKey})」，与当前游戏「${gameInfo.gameName} (${gameInfo.gameKey})」标识不一致！确定仍要覆盖本地存档吗？`
          : t('importConfirm') || '确定要将云端存档覆盖导入到本地吗？';

      playSeDialogOpen();
      showGlogalDialog({
        title: mismatchMsg,
        leftText: tCommon('yes'),
        rightText: tCommon('no'),
        leftFunc: async () => {
          try {
            await applyGameImportData(saveData);
            setStatusKind('ok');
            setStatusText(`✅ 云端存档已导入完成 · ${formatCloudMetaLine(meta, cfg.gameKey, cfg.profile)}`);
          } catch (applyErr: any) {
            setStatusKind('err');
            setStatusText(`❌ 导入应用失败：${applyErr?.message || applyErr}`);
          }
        },
        rightFunc: () => {
          setStatusKind('normal');
          setStatusText('已取消云端存档导入');
        },
      });
    } catch (err: any) {
      setStatusKind('err');
      setStatusText(`❌ 下载失败：${err?.message || err}`);
    } finally {
      setBusy(false);
    }
  };

  const handleFetchGames = async () => {
    setGamesListOpen(true);
    setGamesLoading(true);
    setGamesError('');
    try {
      const games = await listCloudGames(inputEndpoint, inputToken);
      setGamesList(games);
    } catch (err: any) {
      setGamesError(err?.message || String(err));
    } finally {
      setGamesLoading(false);
    }
  };

  const statusCls =
    statusKind === 'ok'
      ? `${styles.cloudStatus} ${styles.cloudStatusOk}`
      : statusKind === 'err'
        ? `${styles.cloudStatus} ${styles.cloudStatusErr}`
        : styles.cloudStatus;

  return (
    <div className={styles.cloudWrap}>
      <div className={styles.cloudBtnRow}>
        <div
          className={buttonStyles.NormalButton}
          onClick={handleUpload}
          onMouseEnter={playSeEnter}
        >
          {busy ? '...' : t('upload') || '上传至云端'}
        </div>
        <div
          className={buttonStyles.NormalButton}
          onClick={handleDownload}
          onMouseEnter={playSeEnter}
        >
          {t('download') || '从云端下载'}
        </div>
        <div
          className={`${buttonStyles.NormalButton} ${cfgOpen ? buttonStyles.NormalButtonChecked : ''}`}
          onClick={() => {
            playSeClick();
            if (!cfgOpen) {
              const cur = loadEffectiveCloudCfg(gameInfo.gameKey);
              setInputGameKey(cur.gameKey);
              setInputProfile(cur.profile);
              setInputToken(cur.token);
              setInputEndpoint(cur.endpoint);
            }
            setCfgOpen((v) => !v);
          }}
          onMouseEnter={playSeEnter}
        >
          {t('settings') || '云同步设置'}
        </div>
      </div>

      {statusText && <div className={statusCls}>{statusText}</div>}

      {cfgOpen && (
        <div
          className={styles.cloudCfg}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          onKeyUp={(e) => e.stopPropagation()}
        >
          <div className={styles.cloudCfgGrid}>
            <div className={styles.cloudCfgRow}>
              <span className={styles.cloudCfgLabel}>{t('gameKey') || '游戏标识 Key'}</span>
              <input
                className={styles.cloudCfgInput}
                type="text"
                value={inputGameKey}
                onChange={(e) => setInputGameKey(e.target.value)}
                placeholder="自动读取 config.txt 的 Game_key"
              />
            </div>
            <div className={styles.cloudCfgRow}>
              <span className={styles.cloudCfgLabel}>{t('profile') || '存档分组 ID'}</span>
              <input
                className={styles.cloudCfgInput}
                type="text"
                value={inputProfile}
                onChange={(e) => setInputProfile(e.target.value)}
                placeholder="default"
              />
            </div>
            <div className={styles.cloudCfgRow}>
              <span className={styles.cloudCfgLabel}>{t('token') || '同步口令'}</span>
              <input
                className={styles.cloudCfgInput}
                type="password"
                value={inputToken}
                onChange={(e) => setInputToken(e.target.value)}
                placeholder="Bearer 访问口令"
              />
            </div>
            <div className={styles.cloudCfgRow}>
              <span className={styles.cloudCfgLabel}>{t('endpoint') || '服务地址'}</span>
              <input
                className={styles.cloudCfgInput}
                type="text"
                value={inputEndpoint}
                onChange={(e) => setInputEndpoint(e.target.value)}
                placeholder="https://..."
              />
            </div>
          </div>

          <div className={styles.cloudCfgActions}>
            <button
              type="button"
              className={styles.cloudMiniBtn}
              onClick={() => {
                saveEffectiveCloudCfg(gameInfo.gameKey, {
                  gameKey: inputGameKey,
                  profile: inputProfile,
                  token: inputToken,
                  endpoint: inputEndpoint,
                });
                setCfgOpen(false);
                refreshMeta();
              }}
            >
              {t('saveAndRefresh') || '保存并刷新状态'}
            </button>
            <button type="button" className={styles.cloudMiniBtn} onClick={handleFetchGames}>
              {t('viewAll') || '查看云端全部游戏存档'}
            </button>
            <button
              type="button"
              className={styles.cloudMiniBtn}
              onClick={() => {
                const def = resetEffectiveCloudCfg(gameInfo.gameKey);
                setInputGameKey(def.gameKey);
                setInputProfile(def.profile);
                setInputToken(def.token);
                setInputEndpoint(def.endpoint);
                setGamesListOpen(false);
                setCfgOpen(false);
                refreshMeta();
              }}
            >
              {t('resetDefault') || '恢复默认配置'}
            </button>
          </div>

          {gamesListOpen && (
            <div className={styles.cloudList}>
              {gamesLoading && <div>正在加载云端存档列表...</div>}
              {!gamesLoading && gamesError && <div style={{ color: '#9e2a2b' }}>加载失败：{gamesError}</div>}
              {!gamesLoading && !gamesError && gamesList.length === 0 && <div>云端暂无任何游戏的存档记录</div>}
              {!gamesLoading &&
                !gamesError &&
                gamesList.map((g, idx) => {
                  const title = g.gameName ? `${g.gameName} (${g.gameKey})` : g.gameKey;
                  return (
                    <div
                      key={`${g.gameKey}_${g.profile}_${idx}`}
                      className={styles.cloudListItem}
                      onClick={() => {
                        if (g.gameKey) setInputGameKey(g.gameKey);
                        if (g.profile) setInputProfile(g.profile);
                      }}
                    >
                      <span>
                        <b>{title}</b> · 分组 [{g.profile || 'default'}] · {g.slotCount ?? 0} 个存档
                      </span>
                      <span>{formatCloudTime(g.updatedAt)}</span>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
