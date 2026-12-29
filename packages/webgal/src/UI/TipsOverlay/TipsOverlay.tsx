import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSelector } from 'react-redux';
import { RootState } from '@/store/store';
import { WebGAL } from '@/Core/WebGAL';
import { useStageState } from '@/hooks/useStageState';
import useTrans from '@/hooks/useTrans';
import styles from './tipsOverlay.module.scss';

const COLLAPSED_STORAGE_KEY = 'wg_tips_collapsed';

export function TipsOverlay() {
  const GUIState = useSelector((state: RootState) => state.GUI);
  const stageState = useStageState();
  const t = useTrans('tips.');
  const [tipsVersion, setTipsVersion] = useState(0);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLAPSED_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    const onUpdated = () => setTipsVersion((v) => v + 1);
    const evt = WebGAL.tipsManager.getEventName();
    window.addEventListener(evt, onUpdated);
    return () => window.removeEventListener(evt, onUpdated);
  }, []);

  const isGameScreenActive =
    !GUIState.showTitle &&
    !GUIState.showMenuPanel &&
    !GUIState.showBacklog &&
    !GUIState.showExtra &&
    !GUIState.showPanicOverlay &&
    GUIState.showTextBox &&
    !stageState.isDisableTextbox;

  const hasChoose = stageState.PerformList.some((p) => p.id === 'choose');

  const tipText =
    isGameScreenActive && !hasChoose && WebGAL.tipsManager.hasTips()
      ? WebGAL.tipsManager.getTipForState(
          WebGAL.sceneManager.sceneData.currentScene.sceneName,
          Math.max(0, WebGAL.sceneManager.sceneData.currentSentenceId - 1),
          stageState.showText,
          stageState.vocal,
        )
      : '';

  const toggleCollapsed = (next: boolean) => {
    setCollapsed(next);
    try {
      localStorage.setItem(COLLAPSED_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (!tipText) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = (target?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || target?.isContentEditable) return;
      if ((e.key === 't' || e.key === 'T') && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        toggleCollapsed(!collapsed);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [tipText, collapsed, tipsVersion]);

  if (!tipText) return null;

  return createPortal(
    <div
      className={styles.tipsWrap}
      data-wg-gesture-ignore="true"
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onMouseUp={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
    >
      {collapsed ? (
        <button type="button" className={styles.tipsPill} onClick={() => toggleCollapsed(false)}>
          💡 {t('title') || 'TIPS 译注'} (T)
        </button>
      ) : (
        <div className={styles.tipsCard}>
          <div className={styles.tipsHead}>
            <span className={styles.tipsTitle}>💡 {t('title') || 'TIPS 译注'}</span>
            <button type="button" className={styles.tipsToggle} onClick={() => toggleCollapsed(true)}>
              {t('collapse') || '收起'} (T)
            </button>
          </div>
          <div className={styles.tipsBody}>{tipText}</div>
        </div>
      )}
    </div>,
    document.body,
  );
}
